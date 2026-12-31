# Deploying the PWA — nginx as a Service, Certificates, Tablets

The PWA is static files. Everything hard about deploying it is around them: nginx has to serve
those files **and** proxy `/api/` to the backend from the same origin, over TLS that Android will
accept, started by the machine rather than by a person.

The backend half is in [the backend's `docs/deployment.md`](../../backend-offline-first/docs/deployment.md).
The two must agree on one thing above all: **the origin the tablet loads the app from is the
origin its API calls go to.** Get that wrong and every request is cross-origin, which means CORS,
which means the tablets work until they do not.

> **Docker.** The same nginx, packaged as a container with the `dist/` from `npm run build:apk`:
> TLS and site overrides on volumes, security headers (CSP included), a read-only filesystem.
> Procedure: [docker/DEPLOY.md](../docker/DEPLOY.md). The reasoning for each nginx block below
> applies to both. The Docker config is the only one that sends security headers today; the
> systemd and WinSW configs in this file still send none ([roadmap.md §1](roadmap.md)).
> One difference is deliberate: the container's nginx runs as uid 101, never as root, so it
> listens on 8080/8443 inside the container (published as 80/443) and sets
> `absolute_redirect off`. The configs below run a root master process and keep 80/443.

---

## Administrator checklist

Some findings in [issue.md](issue.md) are settled on the server or the network, not in code. The
whole list is kept in one place, the
[administrator checklist](../../backend-offline-first/docs/deployment.md#administrator-checklist--reminders-not-code-work)
in the backend's deployment guide, as a reminder for whoever runs the installation. These are the
ones that concern this repository's half:

- **D-07.** No CA private key on the PWA host. Only nginx's own `key.pem` remains, owned by uid
  101 with mode `0400`. See [Certificates](#certificates).
- **D-11.** A site installed with systemd or WinSW before 2026-12-22 takes the configuration below again:
  it now includes `security-headers.conf`, also in every `location` that sets its own `add_header`.
- **D-10.** QR and barcode scanning is retested through nginx, in a fresh browser profile.
- **D-04.** nginx and the backend share a host, or 8081 admits only the nginx host.
- **Each release.** The update notice appears through the live nginx, and one round goes offline
  and back on a physical Android tablet.

---

## Why TLS is not optional here

Not a policy preference — three features stop existing without it:

| Feature | Needs |
|---|---|
| **Web NFC** | A secure context. Over plain HTTP the API is simply absent, and scanning is the app's whole input method |
| **Service worker** | A secure context. No service worker, no offline |
| **Camera / microphone** | A secure context |

`localhost` counts as secure; a LAN IP does not. So a tablet reaching `http://192.168.1.4` gets an
app that installs, opens, and cannot scan, cannot cache, and cannot photograph. That failure looks
like "the app is broken", not like "TLS is missing".

---

## 1. Build

Build on a machine with network access. The plant host serves files; it needs no Node, no npm
registry, and no internet route.

```bash
npm ci
npm run build:mobile
# dist/
```

**`build:mobile`, not `build`.** It reads `.env.mobile`, which is where `VITE_SERVER_URL` — the
server address a fresh **APK** install starts with — comes from (the same `dist/` goes into the
APK):

```ini
# .env.mobile
VITE_SERVER_URL=https://192.168.1.4
```

Set it to the **PWA's own origin**, with no path and no trailing slash. The browser does not use
it: a production bundle in a browser always calls the origin it was loaded from with relative paths
(`/api/...`), and nginx proxies them — the whole point of the same-origin setup. So this site can
be reached under a new name, or under a name and an IP at once, with no rebuild; only the
certificate's subjectAltName and DNS have to cover every name. See
[README § Server URL rules](../README.md#server-url-rules-srcservicesapiclientts) and
[§ Moving the server to a new address](../README.md#moving-the-server-to-a-new-address).

The output is self-contained: no CDN, no font host, no analytics. The only external strings in the
bundle are error-message URLs inside libraries, and nothing fetches them.

---

# Certificates

## Windows — mkcert

`mkcert` creates a local certificate authority, installs it into the Windows and Java trust
stores, and issues certificates signed by it.

The deployment runs the downloaded executable directly rather than putting it on `PATH`:

```text
D:\MyApp\logsheet-app-requirenment\mkcert\mkcert-v1.4.4-windows-amd64.exe
```

```cmd
cd D:\MyApp\logsheet-app-requirenment\mkcert
mkcert-v1.4.4-windows-amd64.exe -version
```

### Install the local CA

```cmd
mkcert-v1.4.4-windows-amd64.exe -install
```

Already done on this machine looks like this, and is fine:

```text
The local CA is already installed in the system trust store! 👍
The local CA is already installed in Java's trust store! 👍
```

### Find the CA, and know which half to hand out

```cmd
mkcert-v1.4.4-windows-amd64.exe -CAROOT
```

```text
C:\Users\Hadi\AppData\Local\mkcert
├── rootCA.pem        ← distribute this to tablets
└── rootCA-key.pem    ← NEVER distribute this
```

> **`rootCA-key.pem` is the CA's private key.** Anyone holding it can mint a certificate that
> every device trusting this CA will accept — for any hostname, including ones you do not own.
> It stays on the machine that issues certificates and goes nowhere else.

### Issue the server certificate

Issue it for **every name the tablets will type**, in one certificate. A certificate for the IP
alone is not valid for the DNS name, and Android refuses it with an error the operator cannot act
on.

```cmd
mkcert-v1.4.4-windows-amd64.exe pwa.hnp.com 192.168.1.101
```

```text
Created a new certificate valid for the following names:
 - "pwa.hnp.com"
 - "192.168.1.101"

pwa.hnp.com+1.pem
pwa.hnp.com+1-key.pem
```

The `+1` in the filename is mkcert counting the extra name; both entries are in the certificate's
SAN, which is the field browsers actually read.

### Put them where nginx expects

```text
D:\MyApp\nginx\ssl\
├── pwa.hnp.com+1.pem        (or renamed pwa.crt)
└── pwa.hnp.com+1-key.pem    (or renamed pwa.key)
```

Renaming to `pwa.crt` / `pwa.key` is only cosmetic — the contents are unchanged — but it keeps
`nginx.conf` stable when the certificate is reissued under a different name.

### Internal DNS

A certificate proves the name; it does not resolve it. For `https://pwa.hnp.com` to work at all,
internal DNS must map:

```text
pwa.hnp.com → 192.168.1.101
```

The two are independent, and the failure modes look different: a missing DNS record gives "site
cannot be reached", a missing SAN entry gives a certificate warning.

## Linux — openssl

No mkcert needed; the same result with a CA you make once and reuse.

```bash
sudo mkdir -p /etc/nginx/ssl/local && cd /etc/nginx/ssl/local

# 1. The CA — once per plant. Keep ca.key offline; it can mint any certificate.
openssl genrsa -out ca.key 4096
openssl req -x509 -new -nodes -key ca.key -sha256 -days 3650 -out ca.crt \
  -subj "/C=IR/O=Plant/CN=Plant Local CA"

# 2. The server key and request
openssl genrsa -out nginx.key 2048
openssl req -new -key nginx.key -out nginx.csr -subj "/C=IR/O=Plant/CN=192.168.1.4"

# 3. Subject Alternative Names. Not optional: since 2017 every browser IGNORES CN and reads
#    only SAN, so a certificate without this is rejected however correct it looks.
cat > nginx.ext <<'EOF'
subjectAltName = @alt
extendedKeyUsage = serverAuth
[alt]
IP.1  = 192.168.1.4
DNS.1 = plant-pwa.local
EOF

# 4. Sign. 825 days is the maximum browsers accept; longer is silently distrusted.
openssl x509 -req -in nginx.csr -CA ca.crt -CAkey ca.key -CAcreateserial \
  -out nginx.crt -days 825 -sha256 -extfile nginx.ext

sudo chmod 600 nginx.key ca.key
sudo chown root:root nginx.key ca.key
```

`ca.crt` is what goes on the tablets. `nginx.crt` + `nginx.key` are what nginx serves.

Check what you built before trusting it:

```bash
openssl x509 -in nginx.crt -noout -text | grep -A1 "Subject Alternative Name"
```

## Installing the CA on tablets

Do this once per device, before handing it out.

> **Skippable if the tablet gets the APK instead of the browser.** The packaged app bundles this
> site's CA — an Android app ignores a hand-installed CA anyway, since it trusts only the *system*
> store, so the CA had to go inside the APK. The side effect is that an app-only tablet needs the
> APK and nothing else. See [apk.md §5](apk.md#5-certificates-the-trap-that-costs-an-afternoon).
> A tablet that also uses Chrome still needs the steps below.
>
> **The two copies are independent, and both are needed on a tablet that runs both.** Installing
> the CA here does nothing for the app, and the app's bundled copy does nothing for Chrome. When
> the CA is rotated, a dual-use tablet needs the new CA installed *and* a rebuilt APK — miss either
> and that half stops working with the same «ارتباط با سرور برقرار نشد» as a dead network.

The file to transfer is the **CA**, never the server certificate and never a private key:

| Source | File | Note |
|---|---|---|
| Windows (mkcert) | `C:\Users\<you>\AppData\Local\mkcert\rootCA.pem` | Android often will not offer a `.pem` in the file picker — copy it as `rootCA.crt`. The contents are identical; only the extension changes |
| Linux (openssl) | `/etc/nginx/ssl/local/ca.crt` | Already in the right form |

1. Copy that file to the tablet.
2. **Settings → Security → Encryption & credentials → Install a certificate → CA certificate.**
   The exact wording varies by manufacturer and Android version.
3. Confirm the warning. Android will not let you install a CA without a screen lock — set a PIN
   first.
4. Restart Chrome.

> **Installing the wrong file is the usual cause of "I installed it and it still does not
> trust".** `192.168.1.101.pem` or `pwa.hnp.com+1.pem` is the *server* certificate; installing it
> as a CA achieves nothing. It has to be the root that signed it.

Android 11+ hides CA installation behind that path and shows a permanent "network may be
monitored" notice. That is expected, and it is the price of a private CA on a plant network.

> **A tablet without the CA gets an interstitial warning, and a service worker will not install
> behind one.** The app appears to work when the operator clicks through, then fails offline —
> the worst possible symptom, because it appears days later and looks unrelated.

### The same thing in the app, which looks nothing like it

The packaged app has no interstitial and nothing to click through. A missing or wrong CA fails
every request with `CertPathValidatorException`, which reaches the operator as «ارتباط با سرور
برقرار نشد» — identical to a dead network. If the app cannot log in on a tablet where Chrome
reaches the same nginx happily, the CA in the APK is the first thing to check, not the network.
It is copied in from `certs/rootCA.crt` at build time by `npm run ca:apk`; rebuilding the CA means
rebuilding and reinstalling the APK.

## Renewal

A certificate has an expiry and the tablets will stop trusting it that morning, all at once.
Write the date down.

```bash
# Linux
openssl x509 -in /etc/nginx/ssl/local/nginx.crt -noout -enddate
```

```powershell
# Windows — mkcert issues shorter-lived leaf certificates than the openssl recipe above
certutil -dump "D:\MyApp\nginx\ssl\pwa.hnp.com+1.pem" | Select-String "NotAfter"
```

Re-issuing the **server** certificate from the same CA needs no change on the tablets: rerun the
`mkcert` command (or the openssl signing step), replace the two files in `ssl\`, test, and reload.

**"The same CA" is the whole condition, and mkcert will not warn you when it does not hold.**
mkcert signs with whatever CA sits in *this Windows user's* `mkcert -CAROOT` folder. On a
different machine, or as a different user, that is a different CA. If the folder is empty,
`mkcert -install` (which `scripts/setup-mkcert.ps1` runs first) creates a new one without
saying so. A certificate issued there is perfectly valid and is trusted by **nothing in the
fleet**. Every APK and every browser tablet fails the morning it is deployed, with the same
words a dead network produces. So:

- Renew on the machine that holds the plant's CA. Otherwise, point mkcert at a copy of it first:
  `set CAROOT=D:\path\to\plant-ca` (the folder holding the plant's `rootCA.pem` and
  `rootCA-key.pem`) in the same shell, before running mkcert.
- Before reloading nginx, check that the new certificate was issued by the CA the tablets
  trust. Its `issuer` must equal the CA's `subject`:

  ```bash
  openssl x509 -in <new-server-cert>.pem -noout -issuer -enddate
  openssl x509 -in rootCA.pem -noout -subject
  ```

**Back up `rootCA-key.pem` somewhere safe and offline**, beside its `rootCA.pem`. Without it no
further certificate can be issued from this CA. The next renewal then becomes a new CA, an APK
rebuild, and a visit to every tablet (see [apk.md §5](apk.md)). Keep it as a deliberate backup,
not as stray copies: a copy left in a project folder such as `offline-first-pwa/certs/` travels
with every zip and every disk image of that folder. The APK build needs only `rootCA.crt`.

Replacing the **CA** means visiting every device again — which is why the openssl CA above is
valid for ten years, and why mkcert's CA is worth leaving installed rather than reinstalling.

---

# nginx as a service

## Linux — systemd

nginx installs its own unit; there is nothing to write.

```bash
sudo apt install nginx
sudo systemctl enable --now nginx
```

**The security headers come from one file**, the same one the Docker image serves. Copy it from this
repository first; without it `nginx -t` fails and says so:

```bash
sudo install -D -m 644 docker/nginx/snippets/security-headers.conf /etc/nginx/snippets/security-headers.conf
```

It carries the Content-Security-Policy, `nosniff`, `X-Frame-Options`, `Referrer-Policy` and
`Permissions-Policy`. Copy it again when a release changes it. Its last line looks for an HSTS file that
only the image makes; where none exists it does nothing, so there is no HSTS here unless you add it.

Site file — `server` blocks only. `sites-available/*` is included from **inside** the main
`http { … }` block, so `worker_processes`, `events` and `http` cannot appear there; nginx refuses
to load a file that contains them.

```nginx
# /etc/nginx/sites-available/offline-pwa

# How often one address may ask to sign in: about one request a second, up to 30 at once. The backend
# locks a username after five wrong passwords, which stops guessing but not asking.
limit_req_zone $binary_remote_addr zone=pwa_auth:10m rate=60r/m;

server {
    listen 80;
    server_name 192.168.1.4;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name 192.168.1.4;

    ssl_certificate     /etc/nginx/ssl/local/nginx.crt;
    ssl_certificate_key /etc/nginx/ssl/local/nginx.key;

    root  /var/www/offline-first-pwa/dist;
    index index.html;

    # CSP and the other security headers. A location with an add_header of its own inherits
    # none of these, so it includes the file again.
    include /etc/nginx/snippets/security-headers.conf;

    # ── First load and every service-worker update go over plant Wi-Fi ──────────────────
    #
    # The precache is ~1.3 MB, almost all of it JavaScript, and it is fetched in full on a
    # fresh install and again on every deploy. Text compresses 3-4x, so this is the difference
    # between a tablet that is usable in seconds and one an operator gives up on. Already
    # compressed formats (woff2, png, jpeg, webm) are deliberately absent from the list —
    # re-compressing them costs CPU and grows the payload.
    gzip              on;
    gzip_vary         on;
    gzip_min_length   1024;
    gzip_proxied      any;
    gzip_types        text/plain text/css application/javascript application/json
                      image/svg+xml application/manifest+json;

    # A single attachment may be up to 25 MB (app.attachments.max-file-size-bytes). nginx's
    # default is 1 MB, and it rejects the rest with a 413 that the operator reads as "upload
    # failed" and nobody reads as a proxy limit. Only /api/ passes through here — the admin
    # panel's Excel import talks to 8081 directly and is bounded by its own multipart limit.
    # Paired with the backend's app.http.max-json-body-bytes (64 MB): change both together.
    client_max_body_size 64m;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # Vite writes a content hash into every filename under /assets/, so a given URL can
    # never change meaning — cache it for a year and let the hash do the invalidation.
    # This is why sw.js below must be the opposite: it is the one file whose URL stays the
    # same while its content changes, and a cached copy of it freezes the whole fleet on
    # the previous build.
    location /assets/ {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    # The calls that need no session: sign-in, its picture, the one-time code and another one, the device
    # challenge, both enrolment calls. The same limit as the image (docker/DEPLOY.md).
    limit_req_status 429;

    location ~ ^/api/(auth/(login|captcha|challenge|otp(/resend)?)|devices/enrollment-requests(/.*)?)$ {
        limit_req zone=pwa_auth burst=30 nodelay;
        error_page 429 @pwa_rate_limited;

        proxy_pass http://127.0.0.1:8081;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # In the backend's own error shape, so the app shows the sentence.
    location @pwa_rate_limited {
        default_type application/json;
        include /etc/nginx/snippets/security-headers.conf;
        add_header Retry-After   "30" always;
        add_header Cache-Control "no-store" always;
        return 429 '{"message":"تعداد درخواست‌های ورود از این دستگاه بیش از حد مجاز است. کمی صبر کنید و دوباره تلاش کنید."}';
    }

    location /api/ {
        proxy_pass http://127.0.0.1:8081/api/;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $remote_addr;   # overwrite, never append: the backend logs the FIRST entry, so appending lets a client choose its recorded IP
        proxy_set_header X-Forwarded-Proto $scheme;

        # A large attachment on plant Wi-Fi must not be cut off mid-request.
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }

    # The service worker and its manifest must never be served from cache, or a tablet keeps
    # running the previous build for as long as its cached copy is considered fresh — and the
    # symptom is a device that is simply out of date, with nothing failing.
    location ~* (sw\.js|workbox-.*\.js)$ {
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }

    # Not in nginx's mime.types, and the headers above say `nosniff`.
    location = /manifest.webmanifest {
        types { }
        default_type application/manifest+json;
        include /etc/nginx/snippets/security-headers.conf;
        add_header Cache-Control "no-cache";
    }
}
```

```bash
sudo ln -sf /etc/nginx/sites-available/offline-pwa /etc/nginx/sites-enabled/offline-pwa
sudo nginx -t          # must pass
sudo systemctl reload nginx
```

**The sign-in limit counts per client address.** If every tablet reaches this server through one NAT
address they share it, and a shift of thirty signing in within a minute needs about 60–120 requests, half as
many again with one-time codes. Read the access log at a shift change and raise `rate` and `burst` until it fits;
a refused tablet shows «تعداد درخواست‌های ورود از این دستگاه بیش از حد مجاز است…» and works again within
seconds. An installation that copied this file before 2026-12-27 has no limit at all: add the
`limit_req_zone` line and the two `location` blocks to it. The Windows file below has the same ones.

Then look at what a browser gets. Every one of the three must show the policy, because a `location` with
an `add_header` of its own silently drops the inherited ones:

```bash
for p in / /sw.js /manifest.webmanifest; do curl -skI "https://192.168.1.4$p" | grep -i content-security-policy; done
```

**`nginx -t` before every reload.** A reload with a broken config leaves the previous one running,
so the change appears to have done nothing at all — which sends you looking in the wrong place.

## Windows — WinSW

nginx for Windows is a **console application, not a native service**: closing the window kills
it, and a reboot leaves the plant without a PWA. WinSW wraps it and registers it with the Service
Control Manager, in the same bundled mode the backend uses — a renamed WinSW executable with an
XML of the same base name beside it.

### What to expect from nginx on Windows

nginx's own documentation describes the Windows build as **beta**, with limitations that do not
exist on Linux:

- it uses `select()`/`poll()` rather than the scalable event mechanisms used on UNIX;
- several workers can be configured but **only one actually does work**;
- UDP — and therefore QUIC — is not supported.

For this deployment that is acceptable: a few dozen tablets on a plant LAN, serving static files
and proxying one API. For anything throughput-sensitive, Linux is the better host. Use the current
**mainline** Windows distribution, which carries the fixes for the Windows build.

### Layout

```text
D:\MyApp\nginx\
│
├── NginxService.exe     ← the renamed WinSW executable
├── NginxService.xml     ← the service definition
├── nginx.exe            ← nginx itself
│
├── conf\
│   ├── nginx.conf
│   └── mime.types
├── html\
│   └── offline-first-pwa\dist\
├── ssl\
│   ├── pwa.hnp.com+1.pem
│   └── pwa.hnp.com+1-key.pem
└── logs\
    ├── access.log, error.log                  ← nginx's own
    └── NginxService.out/.err/.wrapper.log     ← WinSW's capture
```

### The service definition

`NginxService.xml`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<service>
    <id>Nginx</id>
    <name>NGINX</name>
    <description>NGINX Web Server and Reverse Proxy</description>

    <executable>D:\MyApp\nginx\nginx.exe</executable>
    <startarguments>-p D:/MyApp/nginx/ -c conf/nginx.conf</startarguments>

    <!-- Stopping goes through nginx itself, not through killing the process. -->
    <stopexecutable>D:\MyApp\nginx\nginx.exe</stopexecutable>
    <stoparguments>-p D:/MyApp/nginx/ -c conf/nginx.conf -s quit</stoparguments>

    <workingdirectory>D:\MyApp\nginx</workingdirectory>
    <startmode>Automatic</startmode>

    <logpath>D:\MyApp\nginx\logs</logpath>
    <log mode="roll-by-size">
        <!-- KB, so ~10 MB per file. These are WinSW's captures, not nginx's own logs. -->
        <sizeThreshold>10240</sizeThreshold>
        <keepFiles>10</keepFiles>
    </log>

    <onfailure action="restart" delay="10 sec"/>
    <onfailure action="restart" delay="30 sec"/>
    <onfailure action="restart" delay="60 sec"/>
    <resetfailure>1 hour</resetfailure>

    <!-- Longer than the backend's 30 s: a graceful quit waits for in-flight requests, and an
         attachment upload on plant Wi-Fi is exactly the request worth waiting for. -->
    <stoptimeout>60 sec</stoptimeout>
</service>
```

Three things in there are not interchangeable:

**`startarguments`, not `arguments`.** WinSW requires the `startarguments` form once
`stoparguments` is configured. Using `arguments` alongside `stoparguments` is a configuration
error, and the symptom is a service that will not start with an unhelpful wrapper message.

**`-s quit`, not `-s stop`.** `stop` is a fast shutdown that drops connections in flight; `quit`
is graceful and lets existing requests finish. For a reverse proxy carrying operators' uploads,
graceful is the only sensible default. nginx also requires the signal to be sent by the same user
that started it — which is satisfied here because WinSW launches both under the service account.

**`-p` and `-c` on both.** nginx resolves relative paths against its prefix, so start and stop must
name the *same* prefix and config or the stop command cannot find the running master's PID file
and the service hangs until `stoptimeout` expires.

### Validate before installing

```powershell
cd "D:\MyApp\nginx"
.\nginx.exe -v
.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -t
```

Only continue when the test passes. Installing a service around a config that does not parse just
moves the failure somewhere harder to read.

### Install

```powershell
# PowerShell as Administrator
cd "D:\MyApp\nginx"
.\NginxService.exe install
.\NginxService.exe start
.\NginxService.exe status
Get-Service -Name Nginx
```

### Commands

| Action | Command |
|---|---|
| Install / start / stop / restart / status | `.\NginxService.exe install \| start \| stop \| restart \| status` |
| Re-read the XML | `.\NginxService.exe refresh` |
| Uninstall (stop first) | `.\NginxService.exe stop` then `.\NginxService.exe uninstall` |
| Process tree | `.\NginxService.exe dev ps` |
| Force-terminate a wedged wrapper | `.\NginxService.exe dev kill` |
| Test config | `.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -t` |
| Graceful reload | `.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -s reload` |
| Graceful shutdown | `.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -s quit` |
| Reopen log files | `.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -s reopen` |
| Show processes | `tasklist /fi "imagename eq nginx.exe"` |

`.\NginxService.exe stop` invokes the `-s quit` above, so it is the graceful path — `dev kill` is
a fallback for a wrapper that has stopped responding, not a normal stop.

A healthy instance shows a **master and a worker** in `tasklist`.

### Changing the configuration

A `nginx.conf` edit does not need a service restart. Test, then reload:

```powershell
cd "D:\MyApp\nginx"
.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -t
.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -s reload
```

**Never reload without testing first.** A reload with an invalid config leaves the previous one
running, so the change appears to have done nothing — and you go looking in the wrong place.

### The whole `nginx.conf`

Copy `docker/nginx/snippets/security-headers.conf` from this repository to
`D:\MyApp\nginx\conf\snippets\` first, and delete its last line (`include /etc/nginx/conf.d/…`): that
path is the Docker image's.

There are no `sites-available` / `sites-enabled` directories on Windows, so the top-level
directives are required — this **is** the main file, and `server { }` must sit inside `http { }`
or nginx reports `"server" directive is not allowed here`.

```nginx
worker_processes 1;

events {
    worker_connections 1024;
}

http {
    # Not optional. Without mime.types, Vite's module scripts are served as text/plain and the
    # browser refuses them: "Expected a JavaScript-or-Wasm module script but the server responded
    # with a MIME type of text/plain". The page loads and nothing runs.
    include       mime.types;
    default_type  application/octet-stream;

    # How often one address may ask to sign in: about one request a second, up to 30 at once. The backend
    # locks a username after five wrong passwords, which stops guessing but not asking.
    limit_req_zone $binary_remote_addr zone=pwa_auth:10m rate=60r/m;

    server {
        listen 80;
        server_name pwa.hnp.com 192.168.1.101;
        return 301 https://$host$request_uri;
    }

    server {
        listen 443 ssl;
        server_name pwa.hnp.com 192.168.1.101;

        # Forward slashes, even on Windows — nginx documents this, and backslashes are read as
        # escapes.
        ssl_certificate     D:/MyApp/nginx/ssl/pwa.hnp.com+1.pem;
        ssl_certificate_key D:/MyApp/nginx/ssl/pwa.hnp.com+1-key.pem;

        root  D:/MyApp/nginx/html/offline-first-pwa/dist;
        index index.html;

        # CSP and the other security headers. A location with an add_header of its own inherits
        # none of these, so it includes the file again.
        include D:/MyApp/nginx/conf/snippets/security-headers.conf;

        # ── First load and every service-worker update go over plant Wi-Fi ──────────────────
        #
        # The precache is ~1.3 MB, almost all of it JavaScript, and it is fetched in full on a
        # fresh install and again on every deploy. Text compresses 3-4x, so this is the difference
        # between a tablet that is usable in seconds and one an operator gives up on. Already
        # compressed formats (woff2, png, jpeg, webm) are deliberately absent from the list —
        # re-compressing them costs CPU and grows the payload.
        gzip              on;
        gzip_vary         on;
        gzip_min_length   1024;
        gzip_proxied      any;
        gzip_types        text/plain text/css application/javascript application/json
                          image/svg+xml application/manifest+json;

        # See the Linux block above: 25 MB attachments against nginx's 1 MB default, and the
        # pairing with the backend's app.http.max-json-body-bytes (64 MB).
        client_max_body_size 64m;

        location / {
            try_files $uri $uri/ /index.html;
        }

        # Vite writes a content hash into every filename under /assets/, so a given URL can
        # never change meaning — cache it for a year and let the hash do the invalidation.
        # This is why sw.js below must be the opposite: it is the one file whose URL stays the
        # same while its content changes, and a cached copy of it freezes the whole fleet on
        # the previous build.
        location /assets/ {
            include D:/MyApp/nginx/conf/snippets/security-headers.conf;
            add_header Cache-Control "public, max-age=31536000, immutable";
        }

        # The calls that need no session: sign-in, its picture, the one-time code and another one, the device
        # challenge, both enrolment calls. The same limit as the image (docker/DEPLOY.md).
        limit_req_status 429;

        location ~ ^/api/(auth/(login|captcha|challenge|otp(/resend)?)|devices/enrollment-requests(/.*)?)$ {
            limit_req zone=pwa_auth burst=30 nodelay;
            error_page 429 @pwa_rate_limited;

            proxy_pass http://127.0.0.1:8081;

            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $remote_addr;
            proxy_set_header X-Forwarded-Proto $scheme;
        }

        # In the backend's own error shape, so the app shows the sentence.
        location @pwa_rate_limited {
            default_type application/json;
            include D:/MyApp/nginx/conf/snippets/security-headers.conf;
            add_header Retry-After   "30" always;
            add_header Cache-Control "no-store" always;
            return 429 '{"message":"تعداد درخواست‌های ورود از این دستگاه بیش از حد مجاز است. کمی صبر کنید و دوباره تلاش کنید."}';
        }

        location /api/ {
            proxy_pass http://127.0.0.1:8081/api/;

            proxy_set_header Host              $host;
            proxy_set_header X-Real-IP         $remote_addr;
            proxy_set_header X-Forwarded-For   $remote_addr;   # overwrite, never append: the backend logs the FIRST entry, so appending lets a client choose its recorded IP
            proxy_set_header X-Forwarded-Proto $scheme;

            proxy_read_timeout 300s;
            proxy_send_timeout 300s;
        }

        location ~* (sw\.js|workbox-.*\.js)$ {
            include D:/MyApp/nginx/conf/snippets/security-headers.conf;
            add_header Cache-Control "no-cache";
        }

        # Not in nginx's mime.types, and the headers above say `nosniff`.
        location = /manifest.webmanifest {
            types { }
            default_type application/manifest+json;
            include D:/MyApp/nginx/conf/snippets/security-headers.conf;
            add_header Cache-Control "no-cache";
        }
    }
}
```

> **Watch the semicolons.** Every directive ends in `;`, and `#` runs to the end of the line — so
> a comment placed before the semicolon swallows it and `nginx -t` reports an unhelpful
> "unexpected end of file". Keep path comments on their own lines.

### Logs — four files, two owners

```powershell
cd "D:\MyApp\nginx"
Get-Content ".\logs\error.log" -Tail 100 -Wait                  # nginx itself
Get-Content ".\logs\NginxService.wrapper.log" -Tail 100         # WinSW: did it launch?
Get-Content ".\logs\NginxService.err.log" -Tail 100
```

When the service will not start, read the wrapper log first — it says whether nginx was launched
at all — and `error.log` second, which says why nginx refused. nginx's own logs are not rotated by
WinSW; plan that separately if access logging is left on.

### Updating nginx itself

```powershell
cd "D:\MyApp\nginx"
.\NginxService.exe stop
tasklist /fi "imagename eq nginx.exe"          # must be empty before replacing the binary

Copy-Item ".\nginx.exe" ".\nginx.exe.bak" -Force
Copy-Item ".\conf\nginx.conf" ".\conf\nginx.conf.bak" -Force
# replace the distribution files, keeping your conf\ and ssl\

.\nginx.exe -p D:/MyApp/nginx/ -c conf/nginx.conf -t
.\NginxService.exe start
```

### Windows firewall

```powershell
New-NetFirewallRule -DisplayName "PWA HTTPS 443" -Direction Inbound -LocalPort 443 `
  -Protocol TCP -Action Allow -Profile Domain,Private
New-NetFirewallRule -DisplayName "PWA HTTP redirect 80" -Direction Inbound -LocalPort 80 `
  -Protocol TCP -Action Allow -Profile Domain,Private
```

**Do not open 8081.** nginx reaches the backend over loopback; a tablet never should. Leaving
8081 open gives every device on the plant network a route that bypasses TLS.

---

## Why installing on a tablet is slow, and what to do about it

The service worker precaches **everything** before it reports the install complete. That is the
right design for an app whose whole value is working without a network — but it means the install
time is exactly the time to download the entire precache over plant Wi-Fi, in one go, before the
operator can use anything.

Measured on the current build:

```
1299.8 KB  TOTAL (27 files)
────────────────────────────────
  286.6 KB  assets/vendor-mui-*.js
  218.1 KB  assets/index-*.js
  156.9 KB  assets/vendor-react-*.js
   94.8 KB  assets/vendor-storage-*.js
  ~450   KB  9 × Vazirmatn-*.woff2   ← 35% of the install
```

Two things dominate, and both are fixable without touching a line of application code.

### 1. Nine font weights ship; four are used

`src/main.tsx` imports `vazirmatn/Vazirmatn-font-face.css`, which declares **nine** `@font-face`
rules — weights 100 through 900. Vite emits all nine `.woff2` files and the service worker
precaches every one.

The interface asks for four of them. Counted across the source: `600` (10 uses), `700` (4),
`500` (2), plus `400` as MUI's body default. **Weights 100, 200, 300, 800 and 900 — about
250 KB — are downloaded on every install and never drawn.**

Importing only the four that are used removes a fifth of the install. Two things to know before
doing it:

- `src/theme/noSystemFonts.test.ts` asserts on that exact import line. It is there deliberately,
  so that the bundled font cannot be dropped or replaced by a device font without a test failing
  — see [README § Fonts](../README.md#fonts-nothing-is-read-off-the-device). Update the assertion in the same change; do not delete it.
- Weights are **not** interpolated. If a component later asks for `fontWeight: 300` and 300 is no
  longer bundled, the browser synthesises it from the nearest weight, which on Persian text looks
  wrong rather than merely different.

### 2. The JavaScript is served uncompressed

756 KB of the payload is JavaScript, and nothing in the nginx configuration turns on `gzip`. Text
compresses three to four times; the fonts are already compressed and gain nothing, which is why
the `gzip_types` list in the configurations above names only text formats.

Turning it on takes roughly **550 KB** off the install. Confirm it is actually on — this is the
single most valuable check on this page:

```bash
curl -ks -H "Accept-Encoding: gzip" -o /dev/null -D - \
  https://pwa.hnp.com/assets/index-B6VeUlTD.js | grep -i content-encoding
```

`content-encoding: gzip` means it is working. No such header means every tablet is downloading
the uncompressed bundle, on every install and every update.

### What the two changes are worth

| | Install payload |
|---|---|
| Today | ~1300 KB |
| With gzip | ~750 KB |
| With gzip **and** four font weights | **~450 KB** |

### What not to do

**Do not move the fonts out of the precache into a runtime cache.** It makes the install number
look better and breaks the thing the app exists for: a tablet that installs indoors and is first
opened in a plant with no signal would render Persian text in a fallback face, or not at all.
The install is a one-time cost paid where there is a network; the offline render is not.

**Do not lower `maximumFileSizeToCacheInBytes` to trim the precache.** Anything it excludes is
simply missing offline, silently — the app installs successfully and then fails somewhere else.

**`npm run build:apk` still succeeds when Rollup prints "Some chunks are larger than 500 kB".**
That line is the default `build.chunkSizeWarningLimit`, measured after minification and before
gzip. The chunk over the line is the application file `assets/index-*.js`. Splitting it with a
dynamic `import()`, or raising the limit, does not shrink the install: the service worker
precaches every chunk before the app can be used. The ZXing `.wasm` file is larger and is not
this warning.

### If it is still slow after both

Then it is not the payload. Check, in this order:

1. **The certificate.** A tablet that does not trust the CA shows an interstitial, and a service
   worker will not install behind one — the install appears to hang rather than fail.
2. **`nginx -t` and the access log.** A 404 on one precached asset makes the whole install retry.
3. **Wi-Fi signal at the point of install.** Installing at the far edge of coverage and then
   blaming the app is common; install once near the access point to compare.

## Publishing a new build

```bash
npm run build:mobile
```

```bash
# Linux
sudo rsync -a --delete dist/ /var/www/offline-first-pwa/dist/
```

```powershell
# Windows
robocopy .\dist "D:\MyApp\nginx\html\offline-first-pwa\dist" /MIR
```

No nginx reload is needed — these are static files.

**Name the build.** Set `VITE_APP_VERSION` when building a release, for example to the image tag:
put `VITE_APP_VERSION=1.0.5` in `.env.mobile`, or set it in the environment of the build command. Without it the build is named from `package.json` and
the UTC build minute, for example `1.0.0+20261207.0412`. The tablet reports it with its backlog,
and «نشست‌های اپ موبایل» ("mobile app sessions") in the panel shows which tablets still run an
older build (backend V52).

The new web worker downloads while operators use the current build. It activates once all app windows for that installation close. It also activates when an operator taps «به‌روزرسانی» ("update") on the notice «نسخهٔ جدید برنامه آماده است» ("a new version of the app is ready"). That notice appears on every page except an open round or form, so tell operators to accept it from a list page. To check a tablet yourself, save and close every tab, reopen the app, and verify the expected version. A tablet still running an older immediate-activation build should finish and save its current work before the first rollout.

> **A rollback is not symmetric with a deploy.** Reinstalling an older build on a tablet whose
> IndexedDB was written by a newer one leaves the app unable to open its database; it refuses to
> start rather than delete unsynced readings (rounds and form drafts alike). See
> [docs/storage.md](storage.md#changing-the-schema).

---

## Verifying a deployment

From a tablet, not from the server — the server can reach things the tablet cannot.

1. `https://192.168.1.4` loads with **no certificate warning**. A warning means the CA is not
   installed, and the service worker will not register behind it.
2. Log in. A failure here with the page loading is usually the `/api/` proxy: check
   `proxy_pass` and that the backend answers on 8081.
3. **Settings → server URL** shows the same origin the browser is on, read-only — a browser always
   uses the address it was opened from.
4. Install the app (Chrome menu → *Add to Home screen*), then put the tablet in flight mode and
   open it. It must start, show cached work, and let an operator fill a sheet.
5. Scan a tag. Web NFC only exists in a secure context, so this failing while everything else
   works points straight back at TLS.
6. Come back online and confirm the queue drains.
7. Confirm compression is on — a first install over plant Wi-Fi is where this is felt:

   ```bash
   curl -ks -H "Accept-Encoding: gzip" -o /dev/null -D - https://192.168.1.4/assets/index.js | grep -i content-encoding
   ```

```bash
# From the server, the two things worth checking directly
curl -k https://192.168.1.4/ -o /dev/null -w "%{http_code}\n"
curl -s http://127.0.0.1:8081/actuator/health/readiness
```

---

## When it does not work

| Symptom | Cause |
|---|---|
| Certificate warning on the tablet | CA not installed, or the certificate has no SAN for the address being typed |
| App loads, login fails | `/api/` proxy wrong, or the backend is down. `curl` the readiness probe |
| CORS errors in the console | Something is calling another origin. A browser's production bundle only ever calls its own; in the APK the stored address must be this nginx, not Spring. Same-origin needs no CORS at all |
| Works on one name, empty on another | Each origin has its own local data and login. Work fetched or entered under one name is only visible there until it syncs — README § Moving the server to a new address |
| NFC scanning absent | Not a secure context. Check TLS, not the NFC code |
| Nothing works offline | The service worker never registered — again, usually the certificate |
| Tablets stuck on an old build | `sw.js` is being cached. Confirm the `Cache-Control: no-cache` location block |
| 413 on photo upload | `client_max_body_size` still at nginx's 1 MB default |
| nginx will not start on Windows | Read `logs\NginxService.wrapper.log` first (did WinSW launch it?), then `logs\error.log` (why did nginx refuse?) |
| `"server" directive is not allowed here` | A `server { }` block outside `http { }` in `nginx.conf` |
| JavaScript served as `text/plain`, page blank | `include mime.types;` missing from the `http` block, or `conf\mime.types` absent |
| Service stop hangs until the timeout | Start and stop use different `-p` / `-c`, so `-s quit` cannot find the running master |
| Config edited, nothing changed | A reload with an invalid config keeps the old one running. Always `nginx -t` first |

---

## Related

- [Backend service and database deployment](../../backend-offline-first/docs/deployment.md)
- [Backend Docker installation](../../backend-offline-first/deploy/README.md)
- [Database and application file backup and restore](../../backend-offline-first/docs/backup.md)
- [README § Production Deployment](../README.md#production-deployment)
- [docs/storage.md § Changing the schema](storage.md#changing-the-schema)
- [docs/device-features.md](device-features.md) — what each device capability needs
