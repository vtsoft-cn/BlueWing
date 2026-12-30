import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { VpnProfile } from '../../types/corporateVpn';
import { DEFAULT_VPN_PORT, parseVpnGateway, vpnGatewayAddress } from '../../utils/vpnGateway';

// A submit can switch tabs and temporarily disable the whole fieldset.
// Wait for the commit that makes this field interactive, even when the
// error text itself hasn't changed since the previous submit.
function useInvalidFocus() {
  const ref = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState(false);
  useLayoutEffect(() => {
    if (!pending) return;
    const input = ref.current;
    if (!input || input.matches(':disabled') || !input.getClientRects().length) return;
    input.focus();
    setPending(false);
  });
  return { ref, requestFocus: () => setPending(true) };
}

/** Fail next to the empty field instead of saving an unusable profile. */
export function useVpnAccount(value: string, sms: boolean) {
  const { ref, requestFocus } = useInvalidFocus();
  const [checked, setChecked] = useState(false);
  const error = checked && !value.trim() ? (sms ? '请填写接收短信的手机号。' : '请填写公司账号。') : '';
  return {
    error,
    validate() {
      setChecked(true);
      if (!value.trim()) requestFocus();
      return value.trim();
    },
    input: {
      ref, value, maxLength: 256, autoComplete: 'off', autoCapitalize: 'none', spellCheck: false,
      placeholder: sms ? '接收短信的手机号' : '公司账号',
      'aria-label': '登录账号', 'aria-required': true, 'aria-invalid': !!error,
      'aria-describedby': error ? 'vpn-account-hint' : undefined,
    },
  };
}

/** Keep the typed string intact until blur, including a partially typed custom port. */
export function useVpnGateway(initial: VpnProfile['gateway'], protocol: VpnProfile['protocol']) {
  const [address, setAddress] = useState(() => vpnGatewayAddress(initial));
  const [showError, setShowError] = useState(false);
  const { ref, requestFocus } = useInvalidFocus();
  const { gateway, error } = useMemo(() => {
    try { return {gateway: parseVpnGateway(address)}; }
    catch (e) { return {error: (e as Error).message}; }
  }, [address]);
  const normalize = () => {
    setShowError(!gateway);
    if (gateway) setAddress(vpnGatewayAddress(gateway));
  };
  const example = protocol === 'softether' ? 'vpn.example.com:5555' : 'vpn.example.com:10443';
  return {
    address, gateway,
    hint: showError && error ? error : gateway && gateway.port !== DEFAULT_VPN_PORT
      ? '使用端口 ' + gateway.port : '默认端口 443。其他端口可写成 ' + example,
    validate() {
      normalize();
      if (!gateway) requestFocus();
      return gateway;
    },
    input: {
      ref, value: address, placeholder: '域名、IP 或 HTTPS 链接', spellCheck: false,
      autoComplete: 'off', autoCapitalize: 'none', inputMode: 'url' as const,
      'aria-label': '服务器地址', 'aria-required': true, 'aria-invalid': !!(showError && error),
      'aria-describedby': 'vpn-server-hint',
      onChange(e: React.ChangeEvent<HTMLInputElement>) {
        setAddress(e.target.value);
        setShowError(false);
      },
      onBlur() { if (address.trim()) normalize(); },
    },
  };
}
