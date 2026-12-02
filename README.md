# AllHere

A public, static library for your interview-prep links. No application server or database.

## Run locally

Serve this folder with a static server, for example `python3 -m http.server 8000`, and open `http://localhost:8000`. ES modules and data loading require HTTP; opening the HTML file directly is not supported.

## Publish on GitHub Pages

1. Create a public GitHub repository and upload the project files, including `links.json`.
2. In **Settings → Pages**, choose **Deploy from a branch**, select your branch and `/ (root)`, and save. Wait for the deployment, then open the Pages URL.
3. Create a fine-grained personal access token in GitHub settings. Restrict its repository access to your AllHere repository, grant **Contents: Read and write**, and choose an expiry. If your repository belongs to an organization, its policies may require approval.
4. On the site, choose **Owner access** and enter the repository owner, name, branch, and token. Repeat on each device. Use **Forget token** to remove it from that browser.

The connection check verifies that the token can read the data and the account has repository write access. Token-specific write permission is confirmed when the first change is saved. The token is stored in browser localStorage: other scripts on that origin and anyone with access to that browser profile can access it. Use a trusted device, avoid browser extensions you do not trust, and revoke the token on GitHub if compromised.

Your edits commit directly to `links.json`. You see successful changes immediately on the connected device; public visitors see them after GitHub Pages redeploys. The site and all links are public. Repository write permissions, not the visibility of editing controls, protect the data. You can also edit `links.json` directly on GitHub.

Titles and types are guessed from the URL; the app does not fetch external page titles. Bulk import skips invalid and duplicate links. If a link was edited or deleted elsewhere, reconnect to refresh it before retrying. Git history retains previous versions.

## Tests

Run `npm test` with Node.js 20 or newer. No packages need to be installed.
