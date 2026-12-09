# Rex relay: browser → wss → TCP/Unix

A browser page cannot open a raw TCP or Unix socket, and an `https://` page may only open
`wss://`. A Rex server reachable over SSH or a local socket therefore needs a small bridge
that speaks TLS to the page and a plain socket to Rex. `tools/rex-relay.mjs` is that bridge.

It is one Node.js file with no dependencies and no build step:

- terminates TLS (`wss://`) or runs plaintext behind a TLS-terminating proxy,
- requires a shared token before it opens any upstream connection,
- proxies WebSocket upgrades for `/api/control` and `/api/data` byte-for-byte,
- passes the WebSocket handshake (subprotocols such as `rex.control.v1` and
  `rex.as.<account>`, extension headers) through untouched,
- drains live sockets on `SIGTERM`/`SIGINT`.

It is not a general HTTP proxy. It forwards exactly the two WebSocket endpoints the Velo
client uses, plus an unauthenticated `/healthz`.

## Contract

| Request | Behavior |
|---|---|
| `wss://relay/api/control` | Proxied after authorization; query token removed before the upstream |
| `wss://relay/api/data` | Same |
| `GET /healthz` | `200 {"ok":true,"service":"rex-relay","version":"…","uptimeSec":N}`; no token, no target details |
| `GET /api/control` (no upgrade) | `426 Upgrade Required` |
| Any other path | `404` |
| Missing or wrong token | `403`, before any upstream socket is opened |
| Disallowed page Origin (`--allow-origin`) | `403` |
| Upstream unreachable / connect timeout | `502` / `504` |

The relay token travels either as a query parameter or a bearer header:

```
wss://relay.tailnet.ts.net:47800/api/control?token=<token>
Authorization: Bearer <token>
```

Browsers cannot set headers on a `WebSocket` constructor, so the query form is the one the
Velo client uses. The relay strips `token` from the query string before forwarding, and
drops `Authorization` and `Proxy-Authorization`, so Rex never sees the relay credential.

Everything else in the handshake is preserved: `Origin`, `Host`, `Sec-WebSocket-Key`,
`Sec-WebSocket-Version`, `Sec-WebSocket-Protocol`, `Sec-WebSocket-Extensions`,
`Connection: Upgrade`. Rex's own origin policy and account subprotocol still apply; the
relay token is transport authorization, not Rex account authentication.

## Quick start

The relay needs a target and a token. It fails closed without both.

```sh
# 32 random bytes, hex encoded
token=$(openssl rand -hex 32)

# TLS mode (wss) — the normal deployment
node tools/rex-relay.mjs \
  --listen 100.101.102.103:47800 \
  --target unix:/home/rex/.rex/rex.sock \
  --cert relay.tailnet.ts.net.crt \
  --key relay.tailnet.ts.net.key \
  --token "$token"
```

```text
[rex-relay] listening wss://100.101.102.103:47800 -> unix:/home/rex/.rex/rex.sock
```

The target can be either form:

```sh
--target tcp:127.0.0.1:47700     # Rex on a TCP port
--target 127.0.0.1:47700         # tcp: is optional
--target unix:/run/user/1000/rex/rex.sock
--target /run/user/1000/rex/rex.sock
```

With `--token-file`, keep the secret out of the process list and shell history:

```sh
openssl rand -hex 32 > /etc/rex-relay.token
chmod 600 /etc/rex-relay.token
node tools/rex-relay.mjs --target unix:/run/rex.sock \
  --cert /etc/rex-relay/relay.crt --key /etc/rex-relay/relay.key \
  --token-file /etc/rex-relay.token
```

Run `node tools/rex-relay.mjs --help` for the full option list. Every option also has an
environment variable, which is convenient for systemd:

| Option | Environment |
|---|---|
| `--target` | `REX_RELAY_TARGET` |
| `--listen` | `REX_RELAY_LISTEN` |
| `--token` | `REX_RELAY_TOKEN` |
| `--token-file` | `REX_RELAY_TOKEN_FILE` |
| `--cert` | `REX_RELAY_CERT` |
| `--key` | `REX_RELAY_KEY` |
| `--origin` | `REX_RELAY_ORIGIN` |
| `--upstream-host` | `REX_RELAY_UPSTREAM_HOST` |
| `--allow-origin` | `REX_RELAY_ALLOW_ORIGIN` |

CLI values win over the environment. `--token` wins over `--token-file`.

## Using it from Velo

Enter the relay as the Rex address, with the token in the query:

```text
https://relay.tailnet.ts.net:47800/?token=<token>
```

The client's locator turns that into:

```text
wss://relay.tailnet.ts.net:47800/api/control?token=<token>
wss://relay.tailnet.ts.net:47800/api/data?token=<token>
```

The query is preserved on both sockets, and the relay removes it upstream. The client
converts `https://` to `wss://`, so entering either scheme is equivalent; `https://` is the
simpler spelling when pasting an address.

If you front the relay with a proxy that maps a path prefix, keep the query string and make
the exact paths `/api/control` and `/api/data` arrive at the relay unchanged. It matches
those exact paths rather than a suffix, and it does not rewrite paths itself.

## Deploying on a tailnet

### A. Relay terminates TLS (recommended)

1. Pick a tailnet hostname for the relay (for example `rex-relay.tailnet-xxxx.ts.net`) and
   issue a certificate on that host:

   ```sh
   sudo tailscale cert rex-relay.tailnet-xxxx.ts.net
   # writes rex-relay.tailnet-xxxx.ts.net.crt and .key in the current directory
   ```

   `tailscale cert` requires HTTPS certificates to be enabled for the tailnet and MagicDNS
   names. Keep the key readable only by the relay user (`chmod 600`).

2. Bind the relay to the tailnet address, not to `0.0.0.0`:

   ```sh
   tailscale ip -4          # e.g. 100.101.102.103
   ```

   Use that address in `--listen`. A public interface plus a token is not equivalent: the
   Tailscale ACL is the first boundary, the token is the second.

3. Open the tailnet ACL to the people who should reach the relay (TCP 47800, or 443 when
   using a port mapping). Everyone on the tailnet is not automatically trusted with this
   endpoint if your ACLs are restrictive.

### B. `tailscale serve` terminates TLS

Run the relay on loopback in plaintext and let Tailscale provide the certificate:

```sh
node tools/rex-relay.mjs --plaintext --listen 127.0.0.1:47800 \
  --target unix:/home/rex/.rex/rex.sock --token-file /etc/rex-relay.token

tailscale serve --bg --https=443 http://127.0.0.1:47800
```

`tailscale serve` must forward HTTP upgrades (WebSocket) for this to work; if it does not,
use mode A. The Velo address is then `https://rex-relay.tailnet-xxxx.ts.net/?token=<token>`.
Do not use `tailscale funnel` unless you intend to expose the relay to the public internet.

### systemd

```ini
# /etc/systemd/system/rex-relay.service
[Unit]
Description=Rex wss relay
After=network-online.target tailscaled.service
Wants=network-online.target

[Service]
User=rex
EnvironmentFile=/etc/rex-relay.env
ExecStart=/usr/bin/node /opt/rex-relay/rex-relay.mjs \
  --listen 100.101.102.103:47800 \
  --target unix:/run/user/1000/rex/rex.sock \
  --cert /etc/rex-relay/relay.tailnet-xxxx.ts.net.crt \
  --key /etc/rex-relay/relay.tailnet-xxxx.ts.net.key
Restart=on-failure
RestartSec=2
KillSignal=SIGTERM
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
```

```sh
# /etc/rex-relay.env — root-owned, 0600, not in version control
REX_RELAY_TOKEN=<openssl rand -hex 32>
```

`SIGTERM` makes the relay stop accepting, end both sides of each live WebSocket, and force
close whatever remains after `--shutdown-grace` ms (default 1000). A second signal exits
immediately.

### Rex server settings

The relay preserves the browser's `Origin` header, so Rex must accept the origin the page is
served from. Start Rex with the matching pattern, as described in the Velo README:

```sh
rex --websocket-origin-pattern 'https://velo.example'
```

The relay's own origin is irrelevant here; the Origin is the page that opened the socket.
If you cannot reconfigure Rex, `--origin <value>` replaces the header the relay sends
upstream. That disables browser-origin separation on the relay hop, so every relay token
holder then appears as the same trusted origin — use it as a last resort.

The relay strips the token from the query before forwarding, but if Rex inspects the query
for other reasons it sees only the remaining parameters. `--upstream-host` pins the `Host`
header when Rex validates it (for example, `--upstream-host rex.internal:47700`).

## Security notes

- **Token required, fail closed.** There is no "no auth" mode. If no token is configured,
  the relay refuses to start. Missing or mismatched tokens get `403` and never reach Rex.
- **Compare in constant time.** Tokens are compared with `crypto.timingSafeEqual` after a
  length check. The token is never logged; startup logs print the bind address, TLS mode and
  target only.
- **Token in the URL is a bearer credential.** In the Velo address field it is stored with
  the remote (localStorage), appears in browser history, and can be copied by anyone who
  sees the screen. Treat it like a password. Rotate it by restarting the relay with a new
  token and updating the address in each client; there is one token per relay, so rotating
  disconnects all users.
- **TLS is the transport.** Use mode A, or mode B with loopback plaintext. `--plaintext` on
  a non-loopback interface sends the token in clear text to anyone on the path; refuse that
  unless another layer (Tailscale, TLS proxy) protects the hop.
- **Strip relay credentials.** `Authorization`, `Proxy-Authorization`, and the query
  `token` parameter are removed before the upstream sees the handshake. `X-Forwarded-For`,
  `X-Forwarded-Proto` and `X-Forwarded-Host` are added for Rex's logs.
- **Limit by origin.** `--allow-origin https://velo.example,https://other.example` rejects
  any page origin not in the list; `*` allows any origin (including no Origin header). This
  is defense in depth against a malicious page that obtains the token, not a replacement
  for it. Values are exact origins, no wildcards or patterns.
- **Network boundary first.** Bind the Tailscale address or loopback, keep the tailnet ACL
  tight, and do not expose the relay with a public port or Funnel. The relay has no rate
  limiting or connection cap; Tailscale is the outer wall.
- **`/healthz` is unauthenticated.** It returns only `ok`, service name, version and
  uptime — no target path, no token, no configuration. It exists so an operator or the
  Tailscale Serve check can confirm the listener without a credential.
- **The relay does not inspect frames.** It is a byte pipe; Rex's authorization, account
  subprotocols and per-session permissions still decide what a client may do. Anyone with
  the relay token can open `/api/control` and `/api/data` as the page origin.

## Verifying a deployment

```sh
curl -sS https://relay.tailnet-xxxx.ts.net:47800/healthz
# {"ok":true,"service":"rex-relay","version":"1.0.0","uptimeSec":12}

curl -sS -o /dev/null -w '%{http_code}\n' https://relay.tailnet-xxxx.ts.net:47800/api/control
# 403 without ?token=..., 426 with a valid token on a plain GET
```

Then open the relay address in Velo's Remotes form (section above) and check that the
session list and a terminal stream both connect. The relay logs one line per opened and
closed WebSocket, with the path and client address but never the token:

```text
[rex-relay] open /api/control 100.64.0.9 -> unix:/home/rex/.rex/rex.sock
[rex-relay] close /api/control 100.64.0.9
```

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `403 Forbidden` with a token | Token differs (typo, stale file, restarted relay with a rotated token), or `--allow-origin` rejected the page |
| `403 forbidden origin` | The page Origin is not in `--allow-origin`; inspect `document.location.origin` |
| `404 unknown relay path` | The address path is not `/api/control` or `/api/data`; pass a root address and let the client derive the paths |
| `404` from `curl /api/...` | Expected: the client opens a WebSocket upgrade, not a GET |
| `426 Upgrade Required` | A plain HTTP request reached an API path; the browser client always upgrades |
| `502 upstream unavailable` | Wrong `--target`; Rex is down; the Unix socket path is wrong or not writable by the relay user |
| `504 upstream connect timed out` | Rex is not accepting (busy, blocked on DNS, wrong host); raise `--connect-timeout` only after checking the target |
| Browser closes with `1006` right after connecting | Rex rejected the handshake (origin policy, account, path) or the upstream died; check the relay log and Rex's log |
| `1006` on every relay restart | Expected: shutdown closes live WebSockets at the TCP level; clients reconnect |
| `ENOENT`/`EACCES` on the Unix target | The socket path must be reachable and writable by the process that runs the relay |

## Limits (by design)

- One upstream target per relay process. Run several relays for several Rex servers, or put
  a tailnet name in front of each.
- No HTTP content proxying: only the two WebSocket endpoints and `/healthz`. Static pages
  must be served elsewhere (for example, Vite, a static host, or the same TLS proxy on a
  different path).
- No frame parsing, compression handling, or subprotocol translation; the handshake and
  frames pass through, so Rex negotiates directly with the browser.
- TCP and Unix sockets only. Windows named pipes are not part of the contract; use the TCP
  target form on Windows.
- No rate limiting, connection cap, or token rotation API: restart the relay to change a
  token.
