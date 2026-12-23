package easyconnect

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/mythologyli/zju-connect/client"
)

const maxResourceBytes = 8 << 20

func resourceFailure(code, stage, reason string) error {
	return &client.ResourceError{Code: code, Stage: stage, Reason: reason}
}

// ResourceReport is deliberately limited to counters and known categories.
// It is useful even in basic logging mode and never contains destinations.
type ResourceReport struct {
	HTTPStatus    int    `json:"httpStatus"`
	ContentType   string `json:"contentType,omitempty"`
	ResponseBytes int    `json:"responseBytes"`
	FetchMs       int64  `json:"fetchMs"`
	ParseMs       int64  `json:"parseMs"`
	Format        string `json:"format,omitempty"`
	Records       int    `json:"records"`
	SkippedTypes  int    `json:"skippedTypes"`
	Duplicates    int    `json:"duplicates"`
	IPRules       int    `json:"ipRules"`
	DomainRules   int    `json:"domainRules"`
	DNSPresent    bool   `json:"dnsPresent"`
	DNSServers    int    `json:"dnsServers"`
	Hosts         int    `json:"hosts"`
	InvalidDNS    int    `json:"invalidDns"`
	Parsed        bool   `json:"parsed"`
}

func (c *Client) loadResources() error {
	var report ResourceReport
	if c.reportResources != nil {
		defer func() { c.reportResources(report) }()
	}
	start := time.Now()
	data, err := c.requestResources(&report)
	report.FetchMs = time.Since(start).Milliseconds()
	if err != nil {
		return err
	}
	start = time.Now()
	err = c.decodeResources(data, &report)
	report.ParseMs = time.Since(start).Milliseconds()
	report.Parsed = err == nil
	return err
}

func fetchFailure(err error, phase string) error {
	if errors.Is(err, context.Canceled) {
		return context.Canceled
	}
	var timeout net.Error
	var dns *net.DNSError
	var cert *tls.CertificateVerificationError
	switch {
	case errors.As(err, &cert):
		phase += " (TLS certificate verification)"
	case errors.As(err, &timeout) && timeout.Timeout():
		phase += " (timeout)"
	case errors.As(err, &dns):
		phase += " (DNS lookup)"
	case errors.Is(err, io.ErrUnexpectedEOF):
		phase += " (truncated response)"
	}
	return resourceFailure("RESOURCE_FETCH_FAILED", "resource-fetch", phase)
}

func (c *Client) requestResources(report *ResourceReport) (string, error) {
	req, err := http.NewRequestWithContext(c.lifecycleCtx, http.MethodGet, "https://"+c.server+"/por/rclist.csp", nil)
	if err != nil {
		return "", fetchFailure(err, "cannot create resource request")
	}
	req.Header.Set("Cookie", "TWFID="+c.twfID)
	// A redirect to a login page is not a policy. Do not forward the session.
	httpClient := *c.httpClient
	httpClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	resp, err := httpClient.Do(req)
	if err != nil {
		return "", fetchFailure(err, "cannot request resource list")
	}
	defer resp.Body.Close()
	report.HTTPStatus = resp.StatusCode
	// Report only known media types, never arbitrary response headers.
	media, _, _ := strings.Cut(resp.Header.Get("Content-Type"), ";")
	switch media = strings.ToLower(strings.TrimSpace(media)); media {
	case "", "application/xml", "text/xml", "text/html", "text/plain", "application/json", "application/octet-stream":
		report.ContentType = media
	default:
		report.ContentType = "other"
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || resp.StatusCode == http.StatusPartialContent {
		return "", resourceFailure("RESOURCE_HTTP_ERROR", "resource-fetch", fmt.Sprintf("resource list returned HTTP %d", resp.StatusCode))
	}

	var buf strings.Builder
	_, err = io.Copy(&buf, io.LimitReader(resp.Body, maxResourceBytes+1))
	report.ResponseBytes = buf.Len()
	if err != nil {
		return "", fetchFailure(err, "cannot read resource list")
	}
	if buf.Len() > maxResourceBytes {
		return "", resourceFailure("RESOURCE_LIMIT_EXCEEDED", "resource-fetch", "resource response exceeds 8 MiB")
	}
	return buf.String(), nil
}
