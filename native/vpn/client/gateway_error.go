package client

import (
	"fmt"
	"strings"
)

// GatewayError keeps protocol metadata out of the error text. A gateway
// message may contain line breaks or words like "failed" and "code". It is
// never a reliable source for the stage, error code or session state.
type GatewayError struct {
	Stage, ServerCode, Message string
	TunnelStatus               byte
	Cause                      error
}

func NewGatewayError(stage string, code any, message string) *GatewayError {
	return &GatewayError{Stage: stage, ServerCode: fmt.Sprint(code), Message: message}
}

func (e *GatewayError) Error() string {
	if strings.TrimSpace(e.Message) != "" {
		return e.Message
	}
	if e.ServerCode != "" {
		return e.ServerCode
	}
	if e.TunnelStatus != 0 {
		return fmt.Sprint(e.TunnelStatus)
	}
	if e.Cause != nil {
		return e.Cause.Error()
	}
	return e.Stage
}

func (e *GatewayError) Unwrap() error { return e.Cause }
