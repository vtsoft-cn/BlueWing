package mobile

import "testing"

func TestNormalizeRoutesKeepsPublicTrafficOutsideTunnel(t *testing.T) {
	got, err := NormalizeRoutes("10.20.0.23/16, 10.20.0.0/16\r\n172.31.5.2/32")
	if err != nil || got != "10.20.0.0/16\n172.31.5.2/32" {
		t.Fatalf("NormalizeRoutes() = %q, %v", got, err)
	}
	for _, input := range []string{"", "0.0.0.0/0", "10.0.0.0/7", "172.16.0.0/11", "192.0.0.0/8", "8.8.8.8/32", "::/0"} {
		if _, err := NormalizeRoutes(input); err == nil {
			t.Errorf("accepted route %q", input)
		}
	}
}

func TestFriendlyNetworkForms(t *testing.T) {
	got, err := NormalizeRoutes("192.168.*, 10.1.2.*, 172.16.0.1, 10.1.2.0/24")
	if err != nil || got != "192.168.0.0/16\n10.1.2.0/24\n172.16.0.1/32" {
		t.Fatalf("routes = %q, %v", got, err)
	}
	for _, input := range []string{"*", "192.*", "172.*", "10.*.2", "10.2.3.4.*", "10..*", "10.1.256.*"} {
		if _, err := NormalizeRoutes(input); err == nil {
			t.Errorf("accepted %q", input)
		}
	}
	if s, err := NormalizeSuffixes("*.Example.test,example.test,*.team.test"); err != nil || s != "example.test\nteam.test" {
		t.Fatalf("suffix = %q, %v", s, err)
	}
	for _, input := range []string{"*.*", "https://example.test", "192.168.*", "a.*.com", "a..b"} {
		if _, err := NormalizeSuffixes(input); err == nil {
			t.Errorf("accepted %q", input)
		}
	}
}
