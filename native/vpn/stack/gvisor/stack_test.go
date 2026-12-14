package gvisor

import (
	"bytes"
	"fmt"
	"io"
	"testing"

	"github.com/mythologyli/zju-connect/client"
	"gvisor.dev/gvisor/pkg/tcpip/stack"
)

var joinedPacketSink []byte

type resourceTestConn struct{ writes int }

func (c *resourceTestConn) Read([]byte) (int, error) { return 0, io.EOF }
func (c *resourceTestConn) Close() error             { return nil }
func (c *resourceTestConn) Write(p []byte) (int, error) {
	c.writes++
	if c.writes == 1 {
		return 0, fmt.Errorf("destination was not published: %w", client.ErrResourceNotFound)
	}
	return len(p), nil
}

func TestEndpointContinuesAfterUnsupportedResource(t *testing.T) {
	conn := &resourceTestConn{}
	failed := make(chan error, 1)
	ep := Endpoint{l3Conn: conn, onFailure: func(_ string, err error) { failed <- err }}
	var packets stack.PacketBufferList
	for _, data := range [][]byte{{0x45, 0x01}, {0x45, 0x02}} {
		packet := makeInboundPacketBuffer(data, len(data))
		defer packet.DecRef()
		packets.PushBack(packet)
	}
	if n, err := ep.WritePackets(packets); n != 2 || err != nil || conn.writes != 2 {
		t.Fatalf("got %d processed and %d writes, error %v", n, conn.writes, err)
	}
	select {
	case err := <-failed:
		t.Fatalf("a single unpublished destination failed the tunnel: %v", err)
	default:
	}
}

func TestStackReportsTerminalReadWithItsOperation(t *testing.T) {
	var operation string
	var err error
	s := Stack{endpoint: &Endpoint{l3Conn: &resourceTestConn{}, onFailure: func(op string, cause error) {
		operation, err = op, cause
	}}}
	s.Run()
	if operation != "VPN packet read" || err != io.EOF {
		t.Fatalf("expected read failure with EOF, got %q, %v", operation, err)
	}
}

func TestJoinPacketSlicesPreservesContent(t *testing.T) {
	slices := [][]byte{{0x45, 0x00}, {}, {0x12, 0x34, 0x56}, {0x78}}
	want := []byte{0x45, 0x00, 0x12, 0x34, 0x56, 0x78}
	if got := joinPacketSlices(slices); !bytes.Equal(got, want) {
		t.Fatalf("joinPacketSlices() = % X, want % X", got, want)
	}
}

func TestInboundPacketBufferPreservesReadBytes(t *testing.T) {
	buf := []byte{0x45, 0x00, 0x12, 0x34, 0x00, 0x00}
	const bytesRead = 4
	packet := makeInboundPacketBuffer(buf, bytesRead)
	defer packet.DecRef()
	got := joinPacketSlices(packet.AsSlices())
	if !bytes.Equal(got[:bytesRead], buf[:bytesRead]) {
		t.Fatalf("packet prefix = % X, want % X", got[:bytesRead], buf[:bytesRead])
	}
}

func TestInboundPacketBufferExcludesUnreadCapacity(t *testing.T) {
	buf := []byte{0x45, 0x00, 0x12, 0x34, 0xde, 0xad}
	const bytesRead = 4
	packet := makeInboundPacketBuffer(buf, bytesRead)
	defer packet.DecRef()

	got := joinPacketSlices(packet.AsSlices())
	if !bytes.Equal(got, buf[:bytesRead]) {
		t.Fatalf("packet = % X, want only read bytes % X", got, buf[:bytesRead])
	}
}

func TestJoinPacketSlicesAllocatesOnce(t *testing.T) {
	slices := [][]byte{make([]byte, 20), make([]byte, 20), make([]byte, 1160)}
	if allocs := testing.AllocsPerRun(1000, func() { joinedPacketSink = joinPacketSlices(slices) }); allocs != 1 {
		t.Fatalf("joinPacketSlices allocations = %v, want 1", allocs)
	}
}

func BenchmarkJoinPacketSlices(b *testing.B) {
	slices := [][]byte{make([]byte, 20), make([]byte, 20), make([]byte, 1160)}
	b.ReportAllocs()
	b.SetBytes(1200)
	for i := 0; i < b.N; i++ {
		joinedPacketSink = joinPacketSlices(slices)
	}
}
