# VRChat Optimization Estimator (VRCOE)

A clickable prototype that helps VRChat avatar creators track performance stats, compare versions and platforms (PC vs Android/iOS), and learn what to optimize first.

**Live site:** https://denvkett.github.io/VRChat-Optimization-Estimator/

## What's in here

| File | What it is |
| --- | --- |
| `index.html` | Page shell: top bar, sidebar, menus |
| `styles.css` | All styling (brand colours `#F6F0FE`, `#0D0C24`, `#7C6DE0`, `#C3B2FD`) |
| `app.js` | The whole app: routing, data, VRChat rank estimates, every screen |
| `assets/` | Logo, avatar previews and doc images |
| `.nojekyll` | Tells GitHub Pages to serve the files as-is |

It's plain HTML, CSS and JavaScript, so there is no build step.

## Publish with GitHub Pages

1. Commit and push these files to `main` (in GitHub Desktop: write a summary, **Commit to main**, then **Push origin**).
2. On GitHub, open the repository's **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, then choose branch **main** and folder **/ (root)**, and click **Save**.
4. After a minute or two the site is live at the address above. Every later push to `main` updates it automatically.

## Run it locally

Open `index.html` in a browser. No server is needed.

## Prototype notes

- Data is saved in your browser's local storage. **Settings → Prototype data → Reset** restores the sample data.
- Sample accounts: `Alex123_Creator` (creator) and `VRCOE_Dev` (developer console). Any password works for these.
- Performance limits follow VRChat's published performance-rank tables and are estimates. Check VRChat's official documentation before relying on them.

## A/B test

Each new visitor is randomly given **Version A** or **Version B** (50/50). The choice is saved in the browser (local storage, with a cookie as backup), so returning visitors see the same version.

- **Version A:** the original login page.
- **Version B:** the login page adds a panel explaining what VRCOE does, with a one-click **Try it with a sample avatar** button that opens a sample avatar without logging in.

Preview either version with `?variant=a` or `?variant=b`, for example https://denvkett.github.io/VRChat-Optimization-Estimator/?variant=b. Previews don't change the visitor's saved version.

Microsoft Clarity receives:
- `variant`: `A` or `B`
- `variant_source`: `new`, `returning` or `preview` (filter out `preview` when reading results)
- events `login_demo`, `login_form`, `login_vrchat` and `register`, showing how each visitor got into the app
