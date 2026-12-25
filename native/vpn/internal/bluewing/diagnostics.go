package bluewing

import (
	"context"
	"io"
	"net/http"
	"net/http/httptrace"
	"sync"
	"time"
)

const diagnosticBodyLimit = 16 * 1024 * 1024

// Capture only bytes consumed by the real HTTP exchange; never eagerly read a streaming body.
type capturedBody struct {
	io.ReadCloser
	mu           sync.Mutex
	data         []byte
	truncated    bool
	length       int64
	eof          bool
	readError    string
	metadataOnly bool
	finish       func()
	once         sync.Once
}

func (b *capturedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	b.mu.Lock()
	b.length += int64(n)
	if err == io.EOF {
		b.eof = true
	} else if err != nil {
		b.readError = scrubText(err.Error())
	}
	if b.metadataOnly {
		b.mu.Unlock()
		if err != nil && b.finish != nil {
			b.once.Do(b.finish)
		}
		return n, err
	}
	remaining := diagnosticBodyLimit - len(b.data)
	if n > remaining {
		b.truncated = true
	}
	if remaining > n {
		remaining = n
	}
	b.data = append(b.data, p[:remaining]...)
	b.mu.Unlock()
	if err != nil && b.finish != nil {
		b.once.Do(b.finish)
	}
	return n, err
}
func (b *capturedBody) snapshot() (string, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return string(b.data), b.truncated
}
func (b *capturedBody) Close() error {
	err := b.ReadCloser.Close()
	if b.finish != nil {
		b.once.Do(b.finish)
	}
	return err
}
func (b *capturedBody) finishCapture(target map[string]any, side string, header http.Header) {
	b.mu.Lock()
	length, eof, failure := b.length, b.eof, b.readError
	raw, truncated := string(b.data), b.truncated
	b.data = nil
	b.mu.Unlock()
	target[side+"Bytes"] = length
	target[side+"EOF"] = eof
	if failure != "" {
		target[side+"ReadError"] = failure
	}
	if b.metadataOnly {
		return
	}
	text, note := bodyText(raw, header, side == "request", truncated)
	target[side+"Body"] = text
	target[side+"BodyTruncated"] = truncated
	if note != "" {
		target[side+"Note"] = note
	}
}

func (t contextTransport) roundTrip(r *http.Request) (*http.Response, error) {
	ctx, cancel := context.WithCancel(r.Context())
	stop := context.AfterFunc(t.ctx, cancel)
	if t.ctx.Err() != nil {
		cancel()
	}
	cleanup := func() { stop(); cancel() }
	started := time.Now()
	entry := map[string]any{"stage": r.URL.Path, "method": r.Method, "url": r.URL.Scheme + "://" + r.URL.Host + r.URL.Path}
	var sent *capturedBody
	var exchange map[string]any
	var headerMu sync.Mutex
	var written http.Header
	var peer string
	var first int64
	if t.trace != nil && t.full {
		written = make(http.Header)
		ctx = httptrace.WithClientTrace(ctx, &httptrace.ClientTrace{
			GotConn: func(info httptrace.GotConnInfo) {
				if info.Conn == nil || info.Conn.RemoteAddr() == nil {
					return
				}
				headerMu.Lock()
				peer = info.Conn.RemoteAddr().String()
				headerMu.Unlock()
			},
			WroteHeaderField: func(k string, v []string) {
				headerMu.Lock()
				defer headerMu.Unlock()
				written[k] = append([]string(nil), v...)
			},
			GotFirstResponseByte: func() { headerMu.Lock(); first = time.Since(started).Milliseconds(); headerMu.Unlock() },
		})
		exchange = map[string]any{"startedAt": started.UTC().Format(time.RFC3339Nano), "url": scrubURL(r.URL),
			"method": r.Method, "protocol": r.Proto, "host": r.Host}
	}
	request := r.Clone(ctx)
	if exchange != nil && r.Body != nil && r.Body != http.NoBody {
		sent = &capturedBody{ReadCloser: r.Body}
		request.Body = sent
	}
	resp, err := t.inner.RoundTrip(request)
	emit := func() {
		if t.trace == nil {
			return
		}
		entry["durationMs"] = time.Since(started).Milliseconds()
		if exchange != nil {
			headerMu.Lock()
			head := r.Header.Clone()
			if head == nil {
				head = make(http.Header)
			}
			for k, v := range written {
				head[k] = append([]string(nil), v...)
			}
			exchange["remoteAddress"] = peer
			exchange["firstByteMs"] = first
			headerMu.Unlock()
			if head.Get("Host") == "" {
				head.Set("Host", r.Host)
			}
			exchange["requestHeaders"] = scrubHeaders(head)
			if sent != nil {
				sent.finishCapture(exchange, "request", head)
			}
			if resp != nil {
				exchange["status"] = resp.StatusCode
				exchange["statusText"] = resp.Status
				exchange["responseProtocol"] = resp.Proto
				exchange["responseHeaders"] = scrubHeaders(resp.Header)
				exchange["uncompressed"] = resp.Uncompressed
				if len(resp.Trailer) > 0 {
					exchange["trailers"] = scrubHeaders(resp.Trailer)
				}
			}
			if err != nil {
				exchange["error"] = scrubText(err.Error())
			}
			exchange["durationMs"] = entry["durationMs"]
			entry["exchange"] = exchange
		}
		t.trace(entry)
	}
	if err != nil {
		cleanup()
		entry["error"] = scrubText(err.Error())
		emit()
		return resp, err
	}
	entry["status"] = resp.StatusCode
	if resp.Body == nil {
		cleanup()
		emit()
		return resp, nil
	}
	body := &capturedBody{ReadCloser: resp.Body, metadataOnly: exchange == nil}
	body.finish = func() {
		defer cleanup()
		if exchange != nil {
			body.finishCapture(exchange, "response", resp.Header)
			entry["responseBytes"] = exchange["responseBytes"]
		} else if t.trace != nil {
			body.finishCapture(entry, "response", resp.Header)
		}
		emit()
	}
	resp.Body = body
	return resp, nil
}
