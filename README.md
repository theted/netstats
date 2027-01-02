# netstats

A machine's live network traffic on a spinning globe. A Go collector captures packet headers, sums
the bytes going to and from each remote host, and places each host on the map with a local DB-IP
database. It streams a snapshot to the browser over Server-Sent Events, and a three.js page draws
one arc per host, with pulses for the traffic.

![The page in public mode. On the left the busiest countries, each with a bar for its traffic, and what has happened since the page opened. Beside them the last two minutes as a stream down the page, blue for downloads on one side and orange for uploads on the other, with new countries and a burst written at their moment, and the two speeds on top. On the right a globe lit by the sun as it stands now, with arcs from Stockholm to hosts around the world.](docs/screenshot.webp)

## Reading the page

- An arc's **width** grows with the log of its host's traffic, and its **colour** says which way most
  of it goes. Pulses take longer to reach hosts with a longer round trip.
- The **lit side** of the earth is in daylight now.
- The **stream** between the list and the globe is the last two minutes, with the speeds right now on
  top: downloads swell toward the list, uploads toward the globe, and a new country or a burst is
  written at its moment. The scale is a square root, so that small traffic shows beside large; the
  thin lines give the measure. Point at the stream to read off a moment. A gap means nothing was
  measured, as while the tab was hidden or the connection was down.
- The list sums the traffic by **country**, **network** (the domain a host name belongs to) or
  **host**. Point at a row to see where it is, and click it to turn the globe there. It works the
  other way round too: point at a country or a host on the globe, and its row lights up. The globe
  stops turning while you point.
- **Since** you opened the page: what has been moved, the busiest moment and who made up most of it,
  and the latest bursts and newcomers. A burst is a moment well above what is usual. It all goes when
  you close the page.
- On a phone the globe comes first, the stream runs across the page, and the list scrolls below it.
- **Space** holds the page still so you can look at a moment, and the stream catches up afterwards.
  **P** saves the globe as a PNG, with its rates and the time but no names or addresses. **?** says
  how to read the page and lists the keys.
- With the system set to reduce motion, the globe holds still, no pulses run, and nothing slides.
- The page draws 30 frames a second while nobody touches it, and every frame of the screen when
  someone does. In a hidden tab it draws nothing and closes its stream.

It runs in two ways:

- **On your own machine:** your connections, with host names and the processes behind them.
- **Public, on a server:** the server's own traffic, for strangers to watch. It's live at
  [globe.sundbergsolutions.se](https://globe.sundbergsolutions.se), showing everything the shared
  EC2 box sends and receives.

## On your own machine

Needs Go, Node, libpcap and `sudo`, once per build, for the capture rights. Open the page in any
browser tab.

```bash
make run    # builds, grants the capture rights (asks for sudo), and serves http://127.0.0.1:7777
```

Packet capture needs `cap_net_raw,cap_net_admin` on the binary (`make caps`), and every Go
rebuild loses them. For frontend work, start the binary once with `-web web/dist`. After that a
change needs only `cd web && npm run build` and a reload. `make dev` gives hot reload on `:5173`,
and `?demo` shows made-up traffic without a collector.

| flag | |
|---|---|
| `-iface` | interface to capture on (default: follow the default route) |
| `-addr` | where to serve the page (default `127.0.0.1:7777`) |
| `-home` | this machine's location, as `lat,lon` or as a public address to geolocate |
| `-geo` | the `.mmdb` database (default `data/dbip-city-lite.mmdb`, fetched by `scripts/fetch-geo.sh`) |
| `-web` | serve the page from a directory instead of the copy built into the binary |
| `-public` | for a page shown to strangers: opaque host ids instead of addresses, no process names |
| `-tick` | how often to send a snapshot (default `250ms`) |
| `-max-flows` | most hosts per snapshot (default 300) |
| `-max-viewers` | most browsers streaming at once (default: no limit) |
| `-max-viewers-per-client` | with `-public`, most streams one client address may hold (default 8) |

Without `-iface` the capture follows the default route, IPv4's or else IPv6's, from Wi-Fi to cable or
onto a VPN. Totals and history go on, and the page says what it moved from and when. If a capture fails,
as when an interface disappears, the page and the log say why, and it starts again: after a second at
first, then after longer pauses up to 30 seconds, or as soon as there is a network again.

URL switches: `?demo`, `?springs` (springy controls), `?solid` (hides the arcs behind the globe), `?noglow`.

The sliders in the corner open the settings, kept in the browser: among them the colours and
**flight paths**, which fly each arc low along the shortest route, climbing out and coming down
like a plane, instead of bowing up off the globe. The bars beside it, or `s`, open the **stats**:

- since the collector started: the traffic each way, its peak, how many distinct hosts and
  countries, and the farthest place reached;
- since the machine booted: the capture interface's own counters, LAN traffic included (Linux);
- the leading countries, ranked by hosts or by traffic, and the busiest services.

## Public mode

`-public` is for a page anyone can open:

- **No addresses.** Each host is identified by a keyed hash under a key that exists only in the
  running process. An id can't be turned back into an address, or linked to the same host after a
  restart.
- **Cities, no finer.** Coordinates are rounded to a tenth of a degree and district names dropped.
- **Nothing is stored.** Snapshots live in memory for one tick. The stats' running totals are
  sums per country and per service, and distinct hosts are counted with HyperLogLog sketches,
  which keep no addresses.
- **No process names.**
- **No interface names or errors.** While nothing is being captured the page says that, and no more.
- **Host names stay.** They come from the server's own DNS lookups, so they name what the server
  connects out to, never who connects in. A DNS answer counts only if it matches a question this
  machine asked.

Each open tab costs the server bandwidth, so the stream is kept small:
- it is gzipped, which makes it about 8–10× smaller, since consecutive snapshots are nearly
  identical;
- the page closes it while its tab is hidden;
- `-tick 1s`, `-max-viewers` and `-max-viewers-per-client` bound the rest, and a viewer that stops
  reading is dropped.

Outside public mode the page shows addresses and processes, so it answers only to an IP address,
`localhost` or this machine's own name.

## Tests

```bash
make test   # go test, then the web typecheck and unit tests
```

## Docker

`docker compose up --build` runs the collector in a container. It uses host networking, so it sees
the host's traffic, and it keeps `NET_RAW` and drops every other capability. The DB-IP database
goes on a volume. `docker/entrypoint.sh` fetches it on the first start and again on any start once
it's over 35 days old. In a container the process names are missing, because the container can't
see the host's processes.

## Deploying (Main Vibe)

This follows archetype B in theted/infrastructure (`ec2-docker.md`, `the-box.md`). A push to
`master` runs the tests and then `deploy.yml`, which SSHes into the box, checks out the commit in
`/opt/netstats` and runs:

```bash
docker compose -f docker-compose.yml -f docker-compose.ec2.yml up -d --build
```

`docker-compose.ec2.yml` adds the public-mode flags. It also listens on `127.0.0.1:8084`, the port
claimed in `the-box.md`: with host networking, `-addr` is what keeps the collector off the internet.

One-time setup on the box:

1. `sudo git clone https://github.com/theted/netstats /opt/netstats && sudo chown -R ubuntu: /opt/netstats`,
   then `touch /opt/netstats/.env`. The deploy passes `--env-file .env`, and compose refuses a missing
   one.
2. `sudo cp deploy/nginx.conf /etc/nginx/sites-available/netstats`,
   `sudo ln -s ../sites-available/netstats /etc/nginx/sites-enabled/`,
   `sudo nginx -t && sudo systemctl reload nginx`
3. At one.com, add `CNAME globe` → `ec2-63-34-177-63.eu-west-1.compute.amazonaws.com`, as for
   snippets and visits. It has to be explicit: the wildcard `CNAME` would otherwise send the name to
   the apex CloudFront site.
4. Once public DNS sends the name to the box, run the command below. Ask a public resolver, as Let's
   Encrypt does. On the box itself, the AWS resolver answers with the private address:
   `curl -s 'https://cloudflare-dns.com/dns-query?name=globe.sundbergsolutions.se&type=A' -H 'accept: application/dns-json'`
   `sudo certbot --nginx -d globe.sundbergsolutions.se`
5. Set the repo secrets `EC2_HOST`, `EC2_USER` and `EC2_SSH_KEY`.

Checks:

```bash
curl -sS -o /dev/null -w '%{http_code} cert=%{ssl_verify_result}\n' https://globe.sundbergsolutions.se/
curl -sN --compressed https://globe.sundbergsolutions.se/events | head -c 500
```

IP geolocation by [DB-IP](https://db-ip.com) (CC BY 4.0).
