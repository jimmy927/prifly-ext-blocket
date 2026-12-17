# prifly-ext-blocket

A prifly extension: read-only Blocket (blocket.se) from any session. You ask
in plain words ("find a desk under 1 500 kr in Uppsala", "diesel Volvos from
2012 in Västra Götaland, cheapest first", "read that ad", "what happened to my
price offer on the phone?") and the session answers through seven tools:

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
- `blocket_connect` (optional `sealed`): connects your Blocket login once, so
  the two tools below work (see "Connecting your Blocket login").
- `blocket_messages` (`page`): your conversations, 20 ad groups a page, newest
  first: ad title, id, link and status; per conversation the other party,
  unread count, last message time, who wrote it, a preview and the
  conversation id. The preview is Blocket's own wording and can be wrong about
  why an offer ended; the amount and real state come from the next tool.
- `blocket_conversation` (`id` or a `https://www.blocket.se/messages/id/<id>`
  link): one conversation: its price offers first (amount, when sent, your
  note, the real state: waiting, accepted, declined, expired or withdrawn,
  with the status page), then the latest 50 messages oldest first, times in
  Stockholm time. An offer of yours that the messages leave open is checked
  on its status page, since a withdrawn offer leaves no message (at most 3
  per call, one request each).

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

- **Read only**: HTTP GET only, to `https://www.blocket.se` only. Searches
  and ads are public and send no cookie (`credentials: "omit"`). Only the
  connect and conversation tools send your Blocket login (the `__flt` cookie, nothing
  else), and only to `/messages` and the two message-list paths of
  `/messages/api/conversations/users/<id>/` (an allowlist in `client.ts`),
  through the same queue. Never a write: no messaging, bidding, accepting or
  declining, saving, reporting or posting, and nothing is marked as read.
- **One request at a time**, queued, with a **random 15–30 s** between one
  request and the next. A request made later than that goes at once. There is
  no hourly or daily limit on the number of requests.
- **No crawling, paging or polling**: a search returns one page and nothing
  fetches the next by itself; the same holds for your conversations, and
  nothing watches for new messages; reading an ad is one request with a link (two
  with a bare id: Blocket's short link redirects once).
- **A refusal stops everything**: HTTP 429 or 403, or a web page where search
  data was expected (a bot check), pauses every request for an hour, and
  nothing is retried. An expired login (HTTP 401 or a redirect to a login
  page) and a login that must pass BankID once (HTTP 403 with
  `eid-verification-required`) are not refusals: one line says how to fix it
  and nothing is paused.
- **A plain, honest User-Agent**: `prifly-ext-blocket/0.2.0 (read-only; one
  request at a time)` — nothing about the reader.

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
- Your messages (needs the login): `GET /messages` (the page that holds your
  user id), then
  `/messages/api/conversations/users/<id>/conversationgroups?offset=…&limit=20&numberOfConversationsInGroup=10`
  and `/messages/api/conversations/users/<id>/conversations/<conversation>/messages?order=desc&size=50`.
  Dates have no zone and are UTC; they are shown in Stockholm time. A price
  offer and its outcome share the transaction in their status link; the state
  is taken from the message type, never its wording, and a type this
  extension does not know is shown as Blocket's own words next to the last
  known state, never guessed. Checked live on 2026-12-15.
- An offer's status page (needs the login):
  `GET /recommerce/transactions/status/buy/<transaction>`, read only for one
  of your offers the messages leave open (still waiting, or its own message
  missing), newest first, at most 3 per conversation call. Blocket writes no
  message when you withdraw an offer; only this page says so. Its state is in
  the page's base64 `data-props` attribute, `uiData.context.transactionState`:
  `BID_MADE` (waiting), `BID_CANCELED` (withdrawn by you), `BID_DECLINED`,
  `BID_TIMED_OUT` (expired) and `SELLER_ACCEPTED`, plus the bid and the steps.
  This state wins over the message type, and a state not listed here is shown
  verbatim. Checked live on 2026-12-17.

Every answer is checked; each of these is one line back to the session: no
hits, an ad removed or not found (HTTP 404/410), a refusal or rate limit
(stop, no retry), an answer whose shape changed (the extension needs an
update), a server fault, a network error and a timeout (15 s).

## Set up

Enable **Blocket** in Settings → Extensions. Only do so if you have Blocket's
written permission yourself (see above). Searching and reading ads need
nothing more. Reading your own conversations needs your Blocket login, once.

## Connecting your Blocket login

Blocket has no password (it mails a code), and the login cookie must never be
visible to a session nor sit on disk. The extension can read only a level 1
`api-token` of the vault, so the cookie is carried in sealed form:

1. `vault_list`: is there a web-login entry `blocket`? If not: `browser_open`
   `https://www.blocket.se/messages`, type your Blocket email address, fetch the
   code with `gmail_search` `from:account@vend.com newer_than:1d` (or
   `outlook_search`) and type it; then press "Verifiera med BankID" in a
   conversation, Fortsätt, and hand the page over with `browser_wait_for_user`
   (BankID is yours); then `browser_save_login` with name `blocket`, and
   `browser_close`.
2. If the entry exists but the login expired or BankID is asked for:
   `vault_browser_open` entry `blocket` at `https://www.blocket.se/messages`, the
   same steps with the `vault_browser_*` tools, and `vault_browser_close` (which
   saves); then connect again.
3. `blocket_connect` makes a one-use RSA key in memory (valid 30 minutes) and
   gives the exact `vault_run` call: a short script, run with `bun -e` (or
   `node -e`) on the entry `blocket`, that reads the saved login and prints only
   the `__flt` cookie encrypted for that key. Pass the printed line back as
   `sealed`: the extension decrypts it in memory, checks the login against
   Blocket, and files it with `api.vault.file` as the entry `blocket-session`.
   You confirm a card; keep level 1. Once per login, which lasts about a year.

Every conversation call reads `blocket-session` afresh from the vault. To
disconnect, delete the vault entry `blocket-session`. Needs a prifly with
`vault-file` (older ones say so).

## Checks

`bun test`, `bun run typecheck`, `bun run check`. Tests run over trimmed,
invented fixtures in `test/fixtures/` and `test/data.ts` (no real ads, sellers,
ids or messages) and never touch the network; the sealing test runs the real
script with `bun` on an invented saved login. `bun smoke.ts [vehicle ad link]` is a by-hand live run of
the real tools: at most five requests, through the same limits, so it takes one
to two minutes.
