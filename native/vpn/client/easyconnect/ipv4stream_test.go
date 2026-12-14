package easyconnect

import (
	"bytes"
	"encoding/binary"
	"errors"
	"io"
	"testing"
)

func testIPv4Datagram(length int, marker byte) []byte {
	packet := bytes.Repeat([]byte{marker}, length)
	packet[0] = 0x45
	binary.BigEndian.PutUint16(packet[2:4], uint16(length))
	return packet
}

func TestIPv4StreamReadsOnePacketAtATime(t *testing.T) {
	ack := testIPv4Datagram(40, 1)
	data := testIPv4Datagram(1400, 2)
	nextACK := testIPv4Datagram(52, 3)
	stream := ipv4Stream{ReadCloser: io.NopCloser(io.MultiReader(
		bytes.NewReader(ack[:2]),
		bytes.NewReader(ack[2:18]),
		bytes.NewReader(append(append(bytes.Clone(ack[18:]), data...), nextACK...)),
	))}
	buf := make([]byte, 1500)
	for index, expected := range [][]byte{ack, data, nextACK} {
		n, err := stream.Read(buf)
		if err != nil || !bytes.Equal(buf[:n], expected) {
			t.Fatalf("packet %d: got length %d and error %v", index, n, err)
		}
	}
	if n, err := stream.Read(buf); n != 0 || !errors.Is(err, io.EOF) {
		t.Fatalf("end of stream: got (%d, %v)", n, err)
	}
}

func TestIPv4StreamConsumesOversizedPacketWithoutLosingNext(t *testing.T) {
	oversized := testIPv4Datagram(maxIPv4Datagram, 1)
	ack := testIPv4Datagram(40, 2)
	stream := ipv4Stream{ReadCloser: io.NopCloser(bytes.NewReader(append(oversized, ack...)))}
	buf := make([]byte, 1500)
	n, err := stream.Read(buf)
	if err != nil || !bytes.Equal(buf[:n], ack) {
		t.Fatalf("next packet: got length %d and error %v", n, err)
	}
}

func TestIPv4StreamReportsTruncation(t *testing.T) {
	packet := testIPv4Datagram(1400, 1)
	stream := ipv4Stream{ReadCloser: io.NopCloser(bytes.NewReader(packet[:500]))}
	if n, err := stream.Read(make([]byte, 1500)); n != 0 || !errors.Is(err, io.ErrUnexpectedEOF) {
		t.Fatalf("truncated packet: got (%d, %v)", n, err)
	}
}
