# Building Addons for Music

**Music** supports pluggable, open addons for custom audio sources, metadata resolvers, and lyrics providers—with **no proprietary auth wall** or central approval required.

## Quick Start (5 Minutes)

1. **Create a manifest** (`addon.json`) describing your addon's ID, name, version, and endpoints.
2. **Implement the resolver** returning track metadata and stream URLs.
3. **Test locally**: Open **Music → Settings → Addons → Add Source**, paste your local or hosted manifest URL, and run **Test Connection**.

## Publishing
- Host your addon on GitHub or any static host.
- Open a Pull Request to add your addon to the **Community Addons** list in `README.md` for visibility and credit.
