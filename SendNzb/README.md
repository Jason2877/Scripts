# Send NZB

Tampermonkey userscript for Firefox. On the sites you choose, clicking an NZB
link sends it straight to SABnzbd. The file is never saved, so there is no
browser download and no "open with" setup.

Current version: **v1.0.2**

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
| Extra link pattern | empty | Optional regex for sites whose NZB links do not end in `.nzb` (for example `/getnzb/`) |

**Test connection** checks the address and API key before you save.

On any other site, the menu also has **Send NZB: use on this site** (and **stop
using on ...** on a listed site) as a shortcut to edit the list.

## Using it

- Click an NZB link on a listed site: it is sent.
- **Shift+click** (or Ctrl, Alt or middle click) a link to download it normally.
- Before the API key is set, a click opens the settings instead.

## Notes

- The script is injected on every http(s) page, because Tampermonkey cannot
  match a list that you edit later. On a site that is not in your list it does
  nothing except add its two menu entries.
- `@connect *` is needed because the SABnzbd address and the NZB sites are
  typed in. Tampermonkey asks once per address unless you allow it always.
- The API key is stored in Tampermonkey's script storage.
