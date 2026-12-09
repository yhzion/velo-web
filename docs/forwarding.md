# Port forwarding: `/forward/<port>` proxy and relay

Velo for Android listens on the phone's `127.0.0.1:<port>` and relays each connection to the
remote through a Rex tunnel block. A browser page cannot listen on a port, cannot open a raw
TCP socket, and cannot bind `127.0.0.1`. The web client therefore has three outcomes for a
localhost link (parity row 31):

1. **Proxy** — the server that delivered the page also answers `/forward/<port>` and dials
   `127.0.0.1:<port>` on its own host. This is the normal `npm run dev` deployment: the page
   and the dev server share a host.
2. **Relay** — a relay daemon on the tailnet answers `/forward/<port>` and dials the target's
   loopback directly, or through the Rex server's tunnel blocks when the relay and the target
   are different hosts. The forwarded page gets the relay's origin, not the Velo page's origin.
3. **Copy** — no proxy or relay is reachable. Velo shows the address and a copy button, and says
   the address opens on the remote host, not in this browser.

`src/app/ports.ts` is the client-side contract: detection, URL shapes, tunnel block info,
the confirmation model and the failure/copy fallback. `docs/relay.md` covers the Rex wss
relay; this document covers the HTTP forward path that sits beside it.

## URL shape

Both transports answer the same path:

```text
<base>/forward/<port><target-path><target-query>#<fragment>
```

| Part | Rule |
|---|---|
| `<port>` | Decimal `1`–`65535`. No sign, no leading zero, no `:`. |
| `<target-path>` | The loopback link's path, starting `/`. `/` when the link has none. |
| `<target-query>` | The link's query, sent to the target unchanged. |
| `#<fragment>` | Kept by the browser only; a proxy never receives it. |

Examples:

```text
http://localhost:5173/           -> /forward/5173/
http://localhost:5173/a?b=1#top  -> /forward/5173/a?b=1#top
https://[::1]:8443/health?x=1    -> /forward/8443/health?x=1
```

`<base>` is empty for the page's own origin (`/forward/…`) and absolute for a relay
(`https://relay.tailnet-xxxx.ts.net:47800/forward/…`). A trailing slash on the base is not
doubled. The relay token, when used, is appended to the query as `token=`; the target never
sees it because the relay strips it.

The forward path is not a generic HTTP proxy: the port is the only target selector, and every
request under one prefix goes to the same `127.0.0.1:<port>`. There is no host, scheme or
absolute URL in the path.

## Same-origin proxy contract

The page server (Vite middleware, a static server with a proxy rule, or a small sidecar)
answers the prefix on the same origin as the page.

### Request

- **Target.** Dial `127.0.0.1:<port>` for IPv4 and loopback, `[::1]` when the target only
  listens on IPv6. Never dial the `Host` header's name, never dial another host, never follow
  a redirect to another host server-side.
- **Scheme.** `http` by default. A target link written `https://localhost:<port>` needs a
  server-side TLS dial; a self-signed development certificate must be trusted by the proxy or
  the request fails `502`. The browser page's scheme is independent of the upstream scheme.
- **Self-port guard.** Refuse a port equal to the proxy's own listening port (or any port in
  its `--forward-deny` list). Dialing itself is an infinite loop, not a forward.
- **Method and body.** Preserve the method, request headers the target needs, and stream the
  body. `Content-Length` and `Transfer-Encoding` are the target's business; the proxy must not
  add its own buffering that changes them.
- **Headers.** Set `Host: 127.0.0.1:<port>` (Vite, Webpack and other dev servers validate
  `Host`), add `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-For`, and strip
  hop-by-hop headers (`Connection`, `Keep-Alive`, `Proxy-Connection`, `TE`, `Trailer`,
  `Transfer-Encoding`, `Upgrade` except for a WebSocket upgrade it handles itself).
- **Cookies.** A path prefix shares the page's cookie jar. Rewrite `Set-Cookie` `Path` to
  `/forward/<port>/…` and drop `Domain` so a forwarded app's session stays under its prefix;
  do not forward Velo's own cookies to the target (strip `Cookie` for values scoped to the
  page root, or at minimum document that a forwarded app can see them). An app that needs its
  cookie on an absolute path outside the prefix will not work in proxy mode.
- **WebSocket.** Pass `Upgrade: websocket` through to the same loopback target (Vite HMR,
  socket.io). If the proxy does not implement upgrades it must answer `501`, never silently
  fall back to HTTP.
- **Timeouts.** Connect timeout 5 s, response headers 30 s, idle 60 s unless the target's own
  headers say otherwise. A connect failure is `502`, a connect timeout `504`.

### Response

- Stream the status line, headers and body unchanged, minus hop-by-hop headers.
- Rewrite `Location` (and `Refresh`, `Content-Location`) on loopback origins to the forward
  path: `http://localhost:5173/login` becomes `/forward/5173/login`. A redirect to a
  non-loopback host is left alone, so OAuth callbacks to a real hostname still work.
- Rewrite `Set-Cookie` as above, including `SameSite` when the browser would otherwise reject
  it on the page's scheme.
- A path-prefix proxy serves the target at a prefix, so **root-absolute URLs break**: an HTML
  document whose assets are `/src/main.ts` or `/assets/app.js` will fetch them from the page
  origin, not from `/forward/<port>/`. The proxy must inject `<base href="/forward/<port>/">`
  into HTML responses (or the app must use relative URLs). A subdomain per port avoids this
  limitation; it is out of scope for this contract.
- Do not set `Access-Control-Allow-Origin` by default: the forwarded page is same-origin with
  the proxy. A cross-origin proxy base needs explicit CORS for Velo's own probes, not for the
  forwarded page.
- Do not cache forwarded responses beyond what the target asked for.

### Status codes

| Code | Meaning |
|---|---|
| `400` | Port malformed, target path contains a decoded control character or backslash |
| `403` | Port not allowed by configuration |
| `404` | Forwarding is disabled on this server |
| `501` | WebSocket upgrade attempted and not supported |
| `502` | Target refused the connection or TLS verification failed |
| `504` | Target connect timed out |

## Relay contract

A relay is the same contract on a base the browser can reach even when the page is served
from another machine. It fails closed and is built from the existing wss relay deployment
shape (`docs/relay.md`):

- **Off by default.** `--forward` enables the prefix; without it every `/forward/…` request is
  `404`.
- **Token.** The relay token is required unless the listener is bound to loopback. A browser
  navigation cannot set `Authorization`, so the token travels as `?token=` and the relay removes
  it before dialing. A cross-origin relay plus a token in the address bar means the forwarded
  page can read that token from `location`: use the port allowlist and rotate the token.
- **Port allowlist.** `--forward-allow 3000,5173,8000-8100` (a list of ports and ranges). A
  request outside it is `403`, checked before any connection. No allowlist and no explicit
  `--forward-any` refuses to start.
- **Origin allowlist.** `--allow-origin` applies to forward requests as it does to the wss
  endpoints. A page from another origin cannot use the relay's forward path.
- **Same HTTP rules.** Methods, bodies, headers, `Host` rewrite, `Location`/`Set-Cookie`
  rewrite, and WebSocket upgrades follow the proxy contract above.

### Relay dialing through a Rex tunnel block

When the relay runs somewhere other than the target host, it may reuse the Rex server's tunnel
blocks instead of dialing a local loopback:

1. Require the Rex connection at control API revision **14** or later (`TUNNEL_API_REVISION`).
   Below that, answer `too-old` and let the client fall back to copying the address.
2. One tunnel block per `(host, port)`: `session.new_block` with
   `flavor: "com.superlogical.tunnel.dial"` and `options: {host, port, client_address}`.
   `client_address` is `127.0.0.1:<the relay's listener port>` and is display-only.
3. For each forwarded HTTP request or WebSocket connection, `session.attach` the block's
   session, `session.own_block` it when this link has not yet claimed it, then `data.connect`
   with `data_ref_id: "conn:<random>"` and `subprotocol: "rex.data.bytes.v1"`. The stream is
   the target's TCP connection: write the request bytes and stream the response back.
4. Only the block's owner may open its streams; another client is closed with `4006`. An empty
   message is a half-close; a stream closed before both halves end resets the other side.
5. Reuse the block for later requests to the same host and port. Close all blocks when the
   relay stops, and sweep blocks whose `last_owner` is this relay but no longer in its forward
   table (`com.superlogical.tunnel.info` answers `last_owner`).

Each HTTP/1.1 request or WebSocket gets its own byte stream; the tunnel does not multiplex
HTTP/2. A keep-alive connection may carry several HTTP requests over one stream, but a relay
that does so must track message boundaries itself. The simple contract is one stream per
request/upgrade.

## Tunnel block info the client consumes

`src/app/ports.ts` reads the control API's block record (the `BlockInfo` shape in
`src/rex/types.ts`) plus the `last_owner` that `com.superlogical.tunnel.info` adds:

```json
{"block_id":"block:fwd","creator_name":"com.superlogical.tunnel",
 "flavor":"com.superlogical.tunnel.dial","last_owner":"client:abc"}
```

| Field | Use |
|---|---|
| `block_id` | Required; the block whose streams the relay opens |
| `flavor` | Must equal `com.superlogical.tunnel.dial`; anything else is not a forward tunnel |
| `creator_name` | `com.superlogical.tunnel`; kept but not required for matching |
| `last_owner` | The only client the server lets open streams; used to sweep stale forwards |

`readTunnelBlock(record)` returns `TunnelBlockInfo` for a tunnel block and `null` otherwise.
The relay keeps the `(host, port)` → block mapping itself; the block info does not carry the
target, so the client cannot infer a port from a block alone. The web client never opens the
bytes stream: it only displays and reuses the relay's forward, so no tunnel bytes cross the
page.

## Detecting a localhost link

A link is forwardable when every one of these holds:

- Scheme `http` or `https` (a bare `localhost:5173/path` is read as `http`).
- Host is the remote's own loopback: `localhost`, `*.localhost`, `127.0.0.0/8`, `0.0.0.0`,
  or `[::1]`. The host is lowercased and brackets are removed.
- Port is 1–65535; a URL with no explicit port uses the scheme's default (80 or 443).
- No credentials (`user:pass@`), no backslash, no raw control character, no
  percent-encoded control character (`%00`–`%1f`, `%7f`) or `%5c`.

Refused even when the text looks like a link: link-local `169.254.0.0/16`, other IPv6
addresses, private hosts such as `10.0.0.5`, `file:`/`javascript:`/`intent:` schemes, and a
name that only resolves on the client. `127.0.0.1.nip.io` is a public name, not a loopback
host, and is opened as a normal URL (the Android core makes the same decision).

The terminal link scanner already tags such text as `forward-port`
(`src/term/links.ts`); `targetFromLinkAction` turns that action into a `ForwardTarget`
without re-scanning the frame.

## Confirmation model

`buildForwardPrompt(target, forwarder)` returns the whole model the screen renders; the
strings below are the Korean copy, the identifiers stay English.

| Field | Forward available | Copy fallback |
|---|---|---|
| `title` | `포트 <port> 포워딩` | `포트 <port> 포워딩` |
| `body` | the address, then where the proxy/relay dials | the address, why no forward is available, and that it opens on the remote host |
| `confirmLabel` | `포워딩` | — (`route` and `url` are `null`) |
| `cancelLabel` | `취소` | `취소` |
| `copyLabel` | `주소 복사` | `주소 복사` |
| `route` | `proxy` / `relay-direct` / `relay-tunnel` | `null` |
| `url` | the URL to open after confirming | `null` |

The screen asks before the first forward of a port, as Android does with **Forward port N?**.
A relay forward is listed until it is stopped; a proxy forward is stateless and ends with the
page. The copy button is always present; in the fallback it is the only action.

### Warnings (always present)

| Code | When | Text gist |
|---|---|---|
| `same-origin` | proxy | The forwarded page runs on Velo's origin and can read saved remotes and reconnect tokens |
| `all-ports` | proxy | The forwarded page can call `/forward/<other>` for every other loopback port the proxy allows |
| `relay-origin` | relay | Every port forwarded through one relay shares its origin and its cookies/storage |
| `relay-token` | relay with a token | The token may be visible in the address and to the forwarded page |
| `remote-loopback` | any forward | A loopback service without authentication is exposed to the browser's network |
| `copy-only` | no forwarder | A copied address does not open in this browser |

## Failure and copy fallback

`forwardFailure(target, code)` is the notice after an attempt:

| Code | Cause |
|---|---|
| `unavailable` | No proxy, no relay, or the page is served from a host without one |
| `refused` | Relay token/allowlist/origin refused the port |
| `timeout` | `504`: the target did not accept in time |
| `upstream` | `502`: target refused, TLS failed, or the dev server is down |
| `too-old` | Rex below API revision 14, so no tunnel block |
| `unknown` | Anything else; `detail` is shown when non-empty |

Every failure notice carries `copyText` (the full `http://localhost:<port>/…` address) and
`copyLabel: "주소 복사"`, because the address may work from the remote host even when this
browser cannot reach it. Copying never claims the link opened.

## Choosing a transport (`chooseForwarder`)

Prefer a relay over a same-origin proxy: the relay keeps the forwarded page on an origin that
does not hold Velo's storage. A relay is not offered when its base is not an absolute
`http(s)://host[:port]`, or when it dials through a session below API revision 14. The proxy is
not offered when its base is neither empty (same origin) nor absolute. With neither, the
prompt is the copy fallback.

Deployment shapes:

| Page served by | Target loopback on | Route |
|---|---|---|
| Vite/dev server on the Rex host | the same host | same-origin proxy (`/forward/…`) |
| Static host on the tailnet | the Rex host | relay on the Rex host, direct dial |
| Static host anywhere | a Rex server's host | relay with a Rex tunnel block |
| `file://` or a host with neither | unknown | copy only |

## Security (read before deploying a forward)

- **The proxy is same-origin with Velo.** A forwarded page can read and change `localStorage`
  (saved remotes, reconnect tokens), IndexedDB, cookies and the service worker scope of the
  Velo origin. This is why the relay is preferred and why the proxy warning is mandatory.
- **Every port behind the proxy is reachable from the forwarded page** through
  `/forward/<port>`. A malicious dev server can probe other loopback services (databases,
  admin panels, Rex's own control port) with the browser's network position. Keep the proxy's
  allowlist narrow and never expose it beyond the tailnet.
- **A relay's forwarded ports share one origin.** Paths under `/forward/<port>` do not isolate
  storage. Use a separate relay host per port if that isolation matters.
- **Tokens in the address are readable** by the forwarded page, browser history and any
  extension. Prefer a short-lived token and the port allowlist over a long-lived shared one.
- **No authentication of the target.** A forward reaches whatever listens on the port,
  including a service with no auth. Bind services to loopback and keep the proxy/relay
  listener on the tailnet or loopback.
- **Mixed content.** An `https://` Velo page cannot open an `http://` relay base (the browser
  blocks it); serve the relay over TLS or the tailnet's HTTPS name.

## Limits

- One port per prefix; no host, scheme or UDP target.
- Path-prefix proxies break root-absolute asset URLs unless the base tag is injected.
- Service workers registered by a forwarded app are scoped under `/forward/<port>/` and
  cannot control the whole origin.
- HTTP/2 is not tunneled; each stream carries HTTP/1.1.
- No port process list in this contract; that is the pane-port picker (`panePorts`) work, a
  separate control API method.

## Verifying a deployment

```sh
# Proxy enabled on the page server: the target's own response, through the prefix
curl -sS -D - http://localhost:41731/forward/5173/ -o /dev/null

# Port malformed / refused
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:41731/forward/0/
curl -sS -o /dev/null -w '%{http_code}\n' http://localhost:41731/forward/22/

# Relay with a token and an allowlist
curl -sS -o /dev/null -w '%{http_code}\n' \
  'https://relay.tailnet-xxxx.ts.net:47800/forward/5173/?token=<token>'
```

The page-side model is pure and has no runtime probe: the integration layer decides whether a
proxy or relay exists (for example by probing `/forward/<port>/` with `HEAD`) and passes the
result to `chooseForwarder`.
