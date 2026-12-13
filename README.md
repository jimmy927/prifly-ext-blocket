# prifly-ext-blocket

A prifly extension: read-only Blocket (blocket.se) from any session. You ask
in plain words ("find a desk under 1 500 kr in Uppsala", "diesel Volvos from
2012 in Västra Götaland, cheapest first", "read that ad") and the session
answers through five tools:

- `blocket_search`: Torget, everything that is not a vehicle — `query`,
  `category` (one of Blocket's 11 top categories) or `subCategory` (a code
  like `1.69.3963`), `location` (a county or a list), `priceMin`,
  `priceMax`, `sellerType` (`private` or `company`), `sort` (`relevance`,
  `newest`, `oldest`, `price_asc`, `price_desc`), `page` (1–10, default 1),
  `limit` (ads shown, 1–50, default 20).
- `blocket_search_cars`: the same plus `make`, `yearMin`/`yearMax`,
  `mileageMin`/`mileageMax` (Swedish mil), `fuel`, `transmission`,
  `bodyType`, `horsepowerMin`/`horsepowerMax`; sorts also `year_desc`,
  `year_asc`, `mileage_asc`, `mileage_desc`.
- `blocket_search_boats`: the same common filters plus `boatType` and
  `lengthMin`/`lengthMax` (feet); sorts also by year and `length_desc`/`length_asc`.
- `blocket_search_motorcycles`: plus `make`, `mcType`, years, mileage and
  `engineVolumeMin`/`engineVolumeMax` (cc); sorts also by year and mileage.
- `blocket_ad` (`url` or `id`): one ad in full — title, price, status, seller
  type (private, or company with its name), location, category, last change,
  details, every picture URL, link and description.

Names are matched without case or Swedish letters (`vastra gotaland`,
`automatisk`, `volvo`); the known values are in `codes.json`, taken from the
filter lists in Blocket's own search answers. The session instructions are
`prompt.md`.

## Permission, and the limits this extension enforces

Blocket's robots.txt forbids automated access without written permission.
The reader who set this extension up states (2026-12-13) that they obtained
written permission from Blocket by e-mail. That permission is **theirs
alone**: it does not extend to anyone else who installs or copies this
extension. Anyone else needs their own written permission from Blocket
before using it. The terms of that e-mail have not been reviewed here, so the
code stays conservative and enforces, for all sessions together
(`client.ts`):

- **Read only**: HTTP GET only, to `https://www.blocket.se` only. No login,
  no cookies (`credentials: "omit"`, no cookie header), no tokens, no
  messaging, bidding, saving or posting.
- **One request at a time**, queued, with a **random 15–30 s** between one
  request and the next. A request made later than that goes at once. There is
  no hourly or daily limit on the number of requests.
- **No crawling, paging or polling**: a search returns one page and nothing
  fetches the next by itself; reading an ad is one request with a link (two
  with a bare id: Blocket's short link redirects once).
- **A refusal stops everything**: HTTP 429 or 403, or a web page where search
  data was expected (a bot check), pauses every request for an hour, and
  nothing is retried.
- **A plain, honest User-Agent**: `prifly-ext-blocket/0.1.0 (read-only search
  and ad reading; one request at a time)` — nothing about the reader.

The limits live in memory: they hold while prifly runs and start fresh when
the extension restarts.

A call can therefore take 15–30 s, and several queued calls can take minutes; that is
normal, not a failure. `blocket_ad` with a bare id takes at least 15–30 s even
when nothing else is queued, since its two requests are spaced too. A call
cancelled while it waits sends nothing and does not delay the others.

## How it reads Blocket

Blocket has no public API. The endpoints are the ones its own pages call,
as the unofficial Python library
[blocket_api](https://github.com/dunderrrrrr/blocket_api) 0.5.4 uses them,
checked against live answers on 2026-12-13:

- Searches: `GET /recommerce/forsale/search/api/search/SEARCH_ID_BAP_COMMON`
  and `/mobility/search/api/search/SEARCH_ID_{CAR,BOAT,MC}_USED`, JSON.
- A Torget ad: its page `/recommerce/forsale/item/<id>`, whose item data is
  JSON inside the page.
- A vehicle ad: its page `/mobility/item/<id>`, read from its schema.org
  JSON-LD and its markup.
- An id alone: `/<id>`, which redirects to the ad's page.

Every answer is checked; each of these is one line back to the session: no
hits, an ad removed or not found (HTTP 404/410), a refusal or rate limit
(stop, no retry), an answer whose shape changed (the extension needs an
update), a server fault, a network error and a timeout (15 s).

## Set up

Nothing to configure: enable **Blocket** in Settings → Extensions. Only do
so if you have Blocket's written permission yourself (see above).

## Checks

`bun test`, `bun run typecheck`, `bun run check`. Tests run over trimmed,
invented fixtures in `test/fixtures/` (no real ads or sellers) and never
touch the network. `bun smoke.ts [vehicle ad link]` is a by-hand live run of
the real tools: at most five requests, through the same limits, so it takes one
to two minutes.
