package easyconnect

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/mythologyli/zju-connect/client"
	"inet.af/netaddr"
)

const exampleRc = `<Rc type="1" proto="0" host="10.8.0.0/24" port="443" />`

func TestGatewayRejectionKeepsCodeAndOriginalMessageSeparate(t *testing.T) {
	body := []byte("<Auth><TwfID>private</TwfID><ErrorCode>20004</ErrorCode><Note>private</Note></Auth>")
	if got := gatewayRejection("Login", body).Error(); got != "20004" {
		t.Fatalf("unexpected rejection %q", got)
	}
	const want = "  登录失败 & retry\n  ref=af7  "
	for _, field := range []string{"Message", "ErrorMsg", "ErrorMessage", "Reason"} {
		response := "<Auth><TwfID>private</TwfID><ErrorCode>20004</ErrorCode><" + field + ">  登录失败 &amp; retry\n  ref=af7  </" + field + "></Auth>"
		err := gatewayRejection("Login", []byte(response))
		var failure *client.GatewayError
		if !errors.As(err, &failure) || failure.Stage != "Login" || failure.ServerCode != "20004" || err.Error() != want {
			t.Fatalf("lost %s, stage or code: %#v", field, err)
		}
		c := &Client{}
		var resource *client.ResourceError
		if err := c.parseResources(response); !errors.As(err, &resource) || resource.ServerCode != "20004" || resource.Reason != want {
			t.Fatalf("lost %s in resources: %#v", field, err)
		}
	}
	for _, data := range []string{"<Auth><ErrorCode>private</ErrorCode></Auth>", "<Auth>private"} {
		if err := gatewayRejection("SMS verification", []byte(data)); err.Error() != "SMS verification failed" {
			t.Fatal("raw authentication response escaped")
		}
	}
}

func TestResourceLimitAfterDeduplication(t *testing.T) {
	var b strings.Builder
	b.WriteString("<Rcs>")
	for i := 1; i <= client.MaxResourceTargets; i++ {
		fmt.Fprintf(&b, `<Rc type="1" proto="tcp" host="x.example" port="%d"/>`, i)
	}
	c := &Client{useDomainResource: true}
	if err := c.parseResources(b.String() + `<Rc type="1" proto="tcp" host="x.example" port="1"/></Rcs>`); err != nil {
		t.Fatal(err)
	}
	var problem *client.ResourceError
	if err := c.parseResources(b.String() + exampleRc + "</Rcs>"); !errors.As(err, &problem) || problem.Code != "RESOURCE_LIMIT_EXCEEDED" {
		t.Fatalf("missing rule limit: %v", err)
	}
}

func TestResourceEndpointWithoutSeparatePort(t *testing.T) {
	c := &Client{useDomainResource: true}
	err := c.parseResources(`<Resource>
		<Rc type="1" proto="tcp" host="https://web.example/app;10.2.0.1:8443"/>
		<Rc type="1" proto="icmp" host="10.2.0.2" port="0~0"/>
	</Resource>`)
	if err != nil || c.domainResources["web.example"][0].PortMin != 443 || c.ipResources[0].PortMax != 8443 || c.ipResources[1].Protocol != "icmp" {
		t.Fatalf("endpoint parsing: %v %+v", err, c.ipResources)
	}
	if err := c.parseResources(`<Rcs><Rc type="2" proto="0" host="web.example"/></Rcs>`); err == nil {
		t.Fatal("missing port widened into all ports")
	}
}

func TestResourceVariantsAndOptionalDNS(t *testing.T) {
	c := &Client{useDomainResource: true}
	var report ResourceReport
	data := "\uFEFF" + `<x:Response xmlns:x="urn:example"><x:Resources>
		<RCS>
		  <RC Type="1" Proto="TCP" Host="10.8.0.0/24;10.9.0.1 ~ 10.9.0.4;" Port="443; 80-81" />
		  <Rc><type>2</type><proto>udp</proto><host>*.Corp.Example.</host><port>53</port></Rc>
		  <Rc type="1" proto="0" host="https://web.example:8443/start" port="0~65535"/>
		  <Rc type="3" />
		</RCS>
		<Rcs>` + exampleRc + `</Rcs>
		<DNS><Servers>0.0.0.0, 10.8.0.2;bad;10.8.0.2</Servers><Data>1:web.example:10.8.0.6;app.example:10.8.0.7;bad</Data></DNS>
	</x:Resources></x:Response>`
	if err := c.decodeResources(data, &report); err != nil {
		t.Fatal(err)
	}
	if report.IPRules != 2 || report.DomainRules != 2 || report.Duplicates != 1 || report.SkippedTypes != 1 ||
		report.DNSServers != 1 || report.InvalidDNS != 3 || report.Hosts != 2 {
		t.Fatalf("unexpected counters %+v", report)
	}
	if c.dnsServer != "10.8.0.2" || c.dnsResource["web.example"][0].String() != "10.8.0.6" {
		t.Fatal("static host or valid secondary DNS lost")
	}
	if !c.ipSet.Contains(netaddr.MustParseIP("10.8.0.255")) || c.ipSet.Contains(netaddr.MustParseIP("10.9.0.5")) ||
		c.ipResources[1].PortMax != 81 || c.domainResources["corp.example"][0].Protocol != "udp" ||
		c.domainResources["web.example"][0].PortMin != 8443 {
		t.Fatal("CIDR, range or port association changed")
	}

	for _, extra := range []string{"", "<Dns/>", `<Dns data="" dnsserver="0.0.0.0"/>`, `<Dns server="invalid"/>`} {
		if err := c.parseResources("<Resource>" + exampleRc + extra + "</Resource>"); err != nil {
			t.Fatal(err)
		}
		servers, err := c.DNSServers()
		if err != nil || len(servers) != 0 || c.dnsServer != "" || len(c.dnsResource) != 0 {
			t.Fatalf("unexpected DNS state for %s: %v %v", extra, servers, err)
		}
	}
}

func TestResourceListPairing(t *testing.T) {
	c := &Client{useDomainResource: true}
	err := c.parseResources(`<Rcs>
	  <Rc type="1" proto="0" host="a.example,b.example" port="443"/>
	  <Rc type="2" proto="1" host="10.0.0.1" port="53；120:123;"/>
	  <Rc type="2" proto="-1" host="10.0.0.2:9000" port="1~65535"/>
	</Rcs>`)
	if err != nil || len(c.domainResources) != 2 || len(c.ipResources) != 3 ||
		c.ipResources[1].PortMin != 120 || c.ipResources[2].PortMax != 9000 {
		t.Fatalf("list pairing: %v %+v", err, c.ipResources)
	}
}

func TestResourceErrorsAreAtomicAndSanitized(t *testing.T) {
	c := &Client{useDomainResource: true}
	if err := c.parseResources(`<Resource><Rcs>` + exampleRc + `</Rcs><Dns dnsserver="10.0.0.1" /></Resource>`); err != nil {
		t.Fatal(err)
	}
	oldSet := c.ipSet
	for _, test := range []struct{ data, code string }{
		{"", "RESOURCE_RESPONSE_INVALID"},
		{"not XML", "RESOURCE_RESPONSE_INVALID"},
		{"<html>SECRET</html>", "RESOURCE_RESPONSE_INVALID"},
		{"<Auth><TwfID>SECRET</TwfID></Auth>", "RESOURCE_RESPONSE_INVALID"},
		{"<Resource><Rcs></SECRET>", "RESOURCE_RESPONSE_INVALID"},
		{"<Resource></Resource>", "RESOURCE_SCHEMA_UNSUPPORTED"},
		{"<Resource><Rcs/></Resource>", "RESOURCE_EMPTY"},
		{"<Rcs>" + exampleRc + "</Rcs><Rcs/>", "RESOURCE_RESPONSE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="x.example" Host="SECRET" port="80"/></Rcs>`, "RESOURCE_SCHEMA_UNSUPPORTED"},
		{`<Rcs><Rc type="1" proto="0" host="10.1.1.1~10.1.1.0" port="80"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="0.0.0.0/0" port="80"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="10.1.1.1/99" port="80"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="a;b;c" port="80;443"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" host="SECRET" port="80"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="a.example" port="65536"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs><Rc type="1" proto="0" host="a.example:80" port="443"/></Rcs>`, "RESOURCE_RULE_INVALID"},
		{`<Rcs>` + exampleRc + `<Rc type="1" proto="unknown" host="SECRET" port="80"/></Rcs>`, "RESOURCE_RULE_INVALID"},
	} {
		var problem *client.ResourceError
		err := c.parseResources(test.data)
		if !errors.As(err, &problem) || problem.Code != test.code || strings.Contains(err.Error(), "SECRET") {
			t.Errorf("expected %s for %q, got %v", test.code, test.data, err)
		}
		if c.ipSet != oldSet || c.dnsServer != "10.0.0.1" {
			t.Fatal("error replaced an existing policy")
		}
	}
}

type resourceTransport func(*http.Request) (*http.Response, error)

func (f resourceTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type resourceReader struct {
	io.Reader
	closed bool
}

func (b *resourceReader) Close() error { b.closed = true; return nil }

type truncatedReader struct{}

func (truncatedReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestResourceFetchReport(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		data   string
		code   string
	}{
		{"ok", 200, "<Rcs>" + exampleRc + "</Rcs>", ""},
		{"http", 403, "SECRET", "RESOURCE_HTTP_ERROR"},
		{"redirect", 302, "SECRET", "RESOURCE_HTTP_ERROR"},
		{"partial", 206, "<Rcs>" + exampleRc + "</Rcs>", "RESOURCE_HTTP_ERROR"},
		{"network", 0, "", "RESOURCE_FETCH_FAILED"},
		{"truncated", 200, "<Resource>", "RESOURCE_FETCH_FAILED"},
		{"empty", 200, "", "RESOURCE_RESPONSE_INVALID"},
		{"oversize", 200, strings.Repeat("x", maxResourceBytes+1), "RESOURCE_LIMIT_EXCEEDED"},
		{"login", 200, "<Auth><ErrorCode>20004</ErrorCode><Note>SECRET</Note></Auth>", "RESOURCE_RESPONSE_INVALID"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var reports []ResourceReport
			c := NewClient(Options{Server: "gateway.invalid", SessionID: "SECRET", Resources: ResourceOptions{Report: func(r ResourceReport) { reports = append(reports, r) }}})
			defer c.Close()
			body := &resourceReader{Reader: strings.NewReader(tc.data)}
			if tc.name == "truncated" {
				body.Reader = io.MultiReader(body.Reader, truncatedReader{})
			}
			calls := 0
			c.httpClient.Transport = resourceTransport(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.Path != "/por/rclist.csp" {
					t.Fatal("unexpected request")
				}
				if tc.status == 0 {
					return nil, errors.New("network SECRET")
				}
				return &http.Response{StatusCode: tc.status, Header: http.Header{
					"Content-Type": {"Text/XML; charset=UTF-8; extension=SECRET"},
					"Location":     {"https://untrusted.invalid/SECRET"},
				}, Body: body}, nil
			})
			err := c.loadResources()
			var problem *client.ResourceError
			if tc.code == "" && err != nil || tc.code != "" && (!errors.As(err, &problem) || problem.Code != tc.code || strings.Contains(err.Error(), "SECRET")) {
				t.Fatalf("expected %s, got %v", tc.code, err)
			}
			if calls != 1 || tc.status != 0 && !body.closed || len(reports) != 1 || reports[0].HTTPStatus != tc.status || reports[0].Parsed != (err == nil) {
				t.Fatalf("calls %d body closed %t reports %+v", calls, body.closed, reports)
			}
			if tc.name == "login" && (problem.ServerCode != "20004" || reports[0].Format != "auth" || reports[0].ContentType != "text/xml") {
				t.Fatal("lost gateway error inside HTTP 200")
			}
			encoded, _ := json.Marshal(reports)
			if strings.Contains(string(encoded), "SECRET") || strings.Contains(string(encoded), "10.8.") {
				t.Fatal("sensitive trace")
			}
		})
	}
	if !errors.Is(fetchFailure(context.Canceled, "request"), context.Canceled) {
		t.Fatal("cancellation was lost")
	}
	if fetchFailure(context.DeadlineExceeded, "request").Error() != "request (timeout)" {
		t.Fatal("missing timeout classification")
	}
}
