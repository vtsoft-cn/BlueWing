package softether

import (
	"bufio"
	"errors"
	"fmt"
	"net"

	"github.com/mythologyli/zju-connect/client"
	protocol "github.com/mythologyli/zju-connect/client/softether/internal"
)

func clientHandshake(config Config, conn net.Conn, reader *bufio.Reader, host string) (protocol.SessionParameters, error) {
	if err := protocol.WriteSignatureRequest(conn, host); err != nil {
		return protocol.SessionParameters{}, fmt.Errorf("softether: send signature: %w", err)
	}
	hello, err := protocol.ReadPackResponse(reader)
	if err != nil {
		return protocol.SessionParameters{}, fmt.Errorf("softether: hello: %w", err)
	}
	if code := hello.GetInt("error"); code != 0 {
		return protocol.SessionParameters{}, client.NewGatewayError("softether/hello", code, hello.GetString("error_message"))
	}
	challenge := hello.GetData("random")
	if hello.GetString("hello") == "" || len(challenge) != 20 {
		return protocol.SessionParameters{}, errors.New("softether: invalid server hello")
	}
	login, err := buildClientLogin(config, challenge, conn, hello)
	if err != nil {
		return protocol.SessionParameters{}, err
	}
	if err := protocol.WritePackRequest(conn, host, login); err != nil {
		return protocol.SessionParameters{}, fmt.Errorf("softether: send login: %w", err)
	}
	welcome, err := protocol.ReadPackResponse(reader)
	if err != nil {
		return protocol.SessionParameters{}, fmt.Errorf("softether: welcome: %w", err)
	}
	if code := welcome.GetInt("error"); code != 0 {
		return protocol.SessionParameters{}, client.NewGatewayError("softether/login", code, welcome.GetString("error_message"))
	}
	parameters, err := protocol.ParseSessionParameters(welcome)
	if err != nil {
		return protocol.SessionParameters{}, err
	}
	return parameters, nil
}
