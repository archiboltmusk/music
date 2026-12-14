# Building Addons for Music

**Music** supports pluggable, open addons for custom audio sources, metadata resolvers, and lyrics providers—with **no proprietary auth wall** or central approval required.

## Quick Start (5 Minutes)

1. **Create a manifest** (`addon.json`) describing your addon's ID, name, version, and endpoints.
2. **Implement the resolver** returning track metadata and stream URLs.
3. **Test locally**: Open **Music → Settings → Addons → Add Source**, paste your local or hosted manifest URL, and run **Test Connection**.

## Finding Community Addons
- Search GitHub for `music-addon` or `bitchord-addon` manifests.
- Paste any manifest URL into **Music → Settings → Addons → Add Source** and click **Test Connection**.

## Publishing
- Fork [addon-template.json](addon-template.json) and host it on GitHub Pages, Cloudflare Workers, or any static host.
- Open a Pull Request to add your addon to the **Community Addons** list in `README.md` for visibility and credit.
