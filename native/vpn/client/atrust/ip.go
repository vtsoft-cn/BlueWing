package atrust

import (
	"context"
	"crypto/tls"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"strconv"
	"time"

	"github.com/mythologyli/zju-connect/client"
	"github.com/mythologyli/zju-connect/log"
)

// A tunnel frame can carry a transport status and an independent business
// code in its JSON body. Do not discard either when the gateway supplies both.
func tunnelRejection(stage string, status byte, code int64, message string) error {
	failure := &client.GatewayError{Stage: stage, TunnelStatus: status, Message: message}
	if code != 0 {
		failure.ServerCode = strconv.FormatInt(code, 10)
	}
	return failure
}

func rejectedFrame(stage string, status byte, payload []byte) error {
	var response authResponseSID
	if json.Unmarshal(payload, &response) != nil {
		return tunnelRejection(stage, status, 0, "")
	}
	return tunnelRejection(stage, status, response.Code, response.Message)
}

func parseIPAuthResponse(data []byte) error {
	var response authResponseSID
	if err := json.Unmarshal(data, &response); err != nil {
		return fmt.Errorf("failed to parse IP tunnel auth response: %w", err)
	}
	if response.Code != 0 {
		return client.NewGatewayError("IP tunnel authentication", response.Code, response.Message)
	}
	return nil
}

func parseIPv4VIPResponse(data []byte) (net.IP, error) {
	if len(data) != 6 {
		return nil, fmt.Errorf("unexpected IPv4 VIP response length: %d", len(data))
	}
	if data[1] != 0x01 {
		return nil, fmt.Errorf("unexpected IPv4 VIP response: %x", data)
	}
	return net.IPv4(data[2], data[3], data[4], data[5]), nil
}

func readIPTunnelResponses(reader io.Reader) (net.IP, error) {
	method := make([]byte, 2)
	if _, err := io.ReadFull(reader, method); err != nil {
		return nil, err
	}
	if method[0] != 0x05 || method[1] != 0xD0 {
		return nil, fmt.Errorf("unexpected IP tunnel auth method response: %x", method)
	}

	authHeader := make([]byte, 4)
	if _, err := io.ReadFull(reader, authHeader); err != nil {
		return nil, err
	}
	if authHeader[0] != 0x53 {
		return nil, fmt.Errorf("unexpected IP tunnel auth response version: 0x%02x", authHeader[0])
	}
	authLength := int(binary.BigEndian.Uint16(authHeader[2:4]))
	authPayload := make([]byte, authLength)
	if _, err := io.ReadFull(reader, authPayload); err != nil {
		return nil, err
	}
	if authHeader[1] != 0 {
		return nil, rejectedFrame("IP tunnel authentication", authHeader[1], authPayload)
	}
	if err := parseIPAuthResponse(authPayload); err != nil {
		return nil, err
	}

	vipHeader := make([]byte, 4)
	if _, err := io.ReadFull(reader, vipHeader); err != nil {
		return nil, err
	}
	vipLength, err := parseInitialVIPHeader(vipHeader)
	if err != nil {
		return nil, err
	}
	if vipLength != 6 {
		return nil, fmt.Errorf("unexpected non-IPv4 VIP response")
	}
	vipData := make([]byte, vipLength)
	if _, err := io.ReadFull(reader, vipData); err != nil {
		return nil, err
	}
	return net.IPv4(vipData[0], vipData[1], vipData[2], vipData[3]), nil
}

var ErrNoReachableNode = errors.New("no reachable aTrust node for IP request")

func (c *Client) getIP() error {
	group := c.MajorNodeGroup
	nodes := c.candidates(group)
	if nodes.primary == "" {
		for id := range c.NodeGroups {
			if candidate := c.candidates(id); candidate.primary != "" {
				group, nodes = id, candidate
				break
			}
		}
	}
	if nodes.primary == "" {
		return ErrNoReachableNode
	}
	conn, _, err := c.dialNodeTLS(c.lifecycleCtx, group)
	if err != nil {
		return err
	}
	defer func(conn *tls.Conn) {
		_ = conn.Close()
	}(conn)

	stop := context.AfterFunc(c.lifecycleCtx, func() { _ = conn.NetConn().Close() })
	defer stop()
	if err := conn.SetDeadline(time.Now().Add(10 * time.Second)); err != nil {
		return err
	}
	authPayload, err := json.Marshal(authRequestSID{Sid: c.sessionID()})
	if err != nil {
		return fmt.Errorf("failed to marshal IP tunnel auth request: %w", err)
	}
	msg := wrapAuthReqData(authPayload, 1)
	if _, err := conn.Write(msg); err != nil {
		return err
	}

	ip, err := readIPTunnelResponses(conn)
	if err != nil {
		return err
	}
	c.setIP(ip)
	log.Printf("Received IP: %s", ip.String())
	return nil
}
