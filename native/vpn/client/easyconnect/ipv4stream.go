package easyconnect

import (
	"encoding/binary"
	"errors"
	"io"
)

const maxTLSApplicationData = 1 << 14
const maxIPv4Datagram = 1<<16 - 1

// ipv4Stream converts the decrypted EasyConnect RX stream into datagrams.
// TLS reads can split a packet or return several packets in one read.
type ipv4Stream struct {
	io.ReadCloser
	buffer  [maxIPv4Datagram + maxTLSApplicationData]byte
	pending []byte
	readErr error
}

func (s *ipv4Stream) Read(p []byte) (int, error) {
	for {
		if len(s.pending) == 0 {
			if err := s.fill(1); err != nil {
				return 0, err
			}
		}
		headerLength := int(s.pending[0]&0x0f) * 4
		if s.pending[0]>>4 != 4 || headerLength < 20 {
			// As before, ignore non-IPv4 messages on the receive channel.
			s.pending = nil
			continue
		}
		if err := s.fill(4); err != nil {
			return 0, err
		}
		packetLength := int(binary.BigEndian.Uint16(s.pending[2:4]))
		if packetLength < headerLength {
			s.pending = nil
			continue
		}
		if err := s.fill(packetLength); err != nil {
			return 0, err
		}
		packet := s.pending[:packetLength]
		s.pending = s.pending[packetLength:]
		if len(packet) <= len(p) {
			return copy(p, packet), nil
		}
		// Consume the entire oversized packet and keep the following packet.
	}
}

func (s *ipv4Stream) fill(size int) error {
	for len(s.pending) < size {
		if s.readErr != nil {
			if len(s.pending) != 0 && errors.Is(s.readErr, io.EOF) {
				return io.ErrUnexpectedEOF
			}
			return s.readErr
		}
		remaining := copy(s.buffer[:], s.pending)
		n, err := s.ReadCloser.Read(s.buffer[remaining : remaining+maxTLSApplicationData])
		s.pending = s.buffer[:remaining+n]
		s.readErr = err
	}
	return nil
}
