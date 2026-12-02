# Constraints

Reference for every Discover step. Step 1 writes it; step 2 updates it.

## Hard constraints
- Output is plain files in the client's Git repo (Markdown/MDX + frontmatter, JSON/YAML): owner asked for a CMS based on Sveltia CMS and Pages CMS, both Git-based.
- The Astro site must still pass `astro build` after every CMS save: a CMS that breaks the client's site is worse than no CMS.
- Editors are non-technical small-business clients: the owner wants "Apple-like" ease of use for a European user.
- The owner does no technical work by hand (owner-facts #8): connecting a client site must be scriptable by Claude.
- Base code licences must allow a commercial white label (to verify per repo in research).

## Soft constraints
- UI language: Polish first, other EU languages later (guess from "European mind"; to confirm).
- AI runs on the Claude subscription, no API key before the first paying client (owner-facts #7): no AI features that need an API key in v1.

## Environment
- Platform: Windows 11 dev machine; Astro client sites (examples: kr8ors-site, malard-site in C:\Users\marci\Desktop\aimh).
- Dependencies: GitHub for client repos (guess; to confirm), a static host for the sites (Cloudflare Pages / Netlify / Vercel; to confirm).
- Access: GitHub org of Kr8ors (to confirm).
