# Send NZB

Tampermonkey userscript for Firefox. On the sites you choose, clicking an NZB
link sends it straight to SABnzbd. The file is never saved, so there is no
browser download and no "open with" setup.

Current version: **v1.3.0**

## What it does

1. On a listed site, a left click on a link to an `.nzb` or `.nzb.gz` file is
   caught before the browser downloads it.
2. The script fetches the file with the browser (cookies and logins work).
3. The contents are checked (gzip header, or `<nzb` for plain files), so a
   login or error page is not sent.
4. The file is uploaded with SABnzbd's `addfile` API call. A connection error
   is retried up to 3 times.
5. It only counts as sent if SABnzbd replies `status: true` with a job ID. A
   duplicate that SABnzbd discards has no job ID and is shown as a failure.
6. A toast shows the result (green sent, red failed). Click it to dismiss.

The upload file name is kept from the link (or the `Content-Disposition`
header) and always ends in `.nzb` or `.nzb.gz` to match the content, because
SABnzbd reads the file according to its name.

## Install

Open `send-nzb.user.js` in the repo on GitHub and use the Raw button.
Tampermonkey offers to install it.

## Updating

The script has an update address, so Tampermonkey can fetch new versions from this
repo. In the Tampermonkey dashboard use "Check for userscript updates", or wait
for its automatic check. An update is only offered when the `@version` in the repo
is higher than the installed one. A copy that was installed before v1.0.1 has no update
address; install it once more from the Raw link.

## Settings

Tampermonkey menu > **Send NZB: settings**.

| Setting | Default | Meaning |
|---|---|---|
| SABnzbd address | `http://localhost:8080` | Include the port; add `/sabnzbd` if you use a URL base |
| API key | empty | SABnzbd Config > General |
| Category | empty | Optional SABnzbd category, e.g. `tv` |
| Sites | `animetosho.org` | One per line; subdomains are included |
| Extra link pattern | empty | Optional regex for sites whose NZB links do not end in `.nzb`. Several patterns are joined with `\|`, for example `/getnzb/\|/send\?id=` |
| Button rules | empty | Optional, one per line. For sites that have only a download button and no link (see below) |

**Test connection** checks the address and API key before you save.

On any other site, the menu also has **Send NZB: use on this site** (and **stop
using on ...** on a listed site) as a shortcut to edit the list.

## Button rules

Some sites have no NZB link, only a button such as
`<button class="download-button" onclick="doOneDownload('abc123')">`. The site's
own JavaScript then builds the download address, so there is nothing for the
script to match. A button rule tells the script how to build that address itself.
One rule per line, parts separated by ` => `:

```
SELECTOR => ID REGEX => LINK TEMPLATE [=> CHECK]
```

| Part | Meaning |
|---|---|
| SELECTOR | CSS selector of the button. A click anywhere inside it counts. |
| ID REGEX | Tested against the button's `onclick` text (or its HTML if it has none). Its groups become `{1}`, `{2}` ... |
| LINK TEMPLATE | The download address. `{1}` is regex group 1. `{name}` is a JavaScript variable of the page, such as `{rss_token}`. |
| CHECK | Optional. A request the site makes before it downloads, written `METHOD url data -> expected reply`. |

If the site checks something first (a daily limit, for example), put that request
in CHECK. The script then makes the same request and only downloads when the
reply is the expected one, so the site's own limits still apply. Use `{name}` in
the CHECK data as well.

Example, for a site whose button calls `doOneDownload('<id>')`, which first
posts `validate=true&rsstoken=<token>` to `/fetch.cfm` and, when the reply is
`0`, opens `https://dl.example.com/fetch/<id>/<token>`:

```
.download-button => doOneDownload\('([a-f0-9]+)'\) => https://dl.example.com/fetch/{1}/{rss_token} => POST https://example.com/fetch.cfm validate=true&rsstoken={rss_token} -> 0
```

Notes:
- The page variable is read from the page, or from `name = "value"` in the page's own scripts.
- If the site sends no file name, the job is named after the page title (the address holds a token, which is never used as a name).
- The rule only applies on sites in your list. The Save button checks each rule and tells you which line is wrong.
- Shift+click a button to run the site's own download instead.
- If a rule does nothing, open the Tampermonkey menu on that page and choose **Send NZB: check this page**. It reports whether the site is in your list, how many elements the selector finds, whether the ID regex matches, and whether the page variables are found (without showing their values). If the page has frames, each one is listed, with whether the script could read it.

## Using it

- Click an NZB link on a listed site: it is sent.
- **Shift+click** (or Ctrl, Alt or middle click) a link or button to use it normally.
- Before the API key is set, a click opens the settings instead.

## Notes

- The script is injected on every http(s) page, because Tampermonkey cannot
  match a list that you edit later. On a site that is not in your list it does
  nothing except add its menu entries.
- Some sites put their download buttons in a frame. The top page watches every
  frame it can read (blank, inline or same-site frames, including ones added
  later), so buttons in them work too. A frame from another site is handled by
  the script running inside it, so that site must be in your list as well. Toasts
  and the settings window always open in the top page. Buttons inside open
  shadow roots are found too.
- `@connect *` is needed because the SABnzbd address and the NZB sites are
  typed in. Tampermonkey asks once per address unless you allow it always.
- The API key is stored in Tampermonkey's script storage.
