# Design standard

PO/UX design output is browser-viewable HTML, CSS, and JavaScript under `design/`. These files show intended pages and interactions; the new project's application architecture determines where the implemented UI lives. Configure the project theme at `docs/UX_THEME_FOUNDATION.md` in the consuming repository before the first UI handoff. It starts without a brand or token values; each UI ticket inherits the choices made for its project.

## Layout

- A shared stylesheet or design-system path named in the UX theme foundation: project colors, type, spacing, control, and status tokens.
- `design/global.css`, when used: shared mockup page styles that import the project's theme.
- `design/components/<name>.html`: reusable component markup; add component-specific CSS or JavaScript beside it when needed.
- `design/page/<name>.html`: complete page mockups that reference the shared theme and components, with page-specific CSS only where needed.
- `design/page/index.html`: navigation page linking to the available page mockups.

Use semantic HTML and working relative asset paths. Keep page-specific behavior in a page JavaScript file so a mockup can be previewed without the application.

## BMad UI handoff

For UI work, `bmad-ux` reads the ticket requirements first, then the consuming project’s theme guide, this standard, and [VISUAL_UX_CONSTRAINTS.md](VISUAL_UX_CONSTRAINTS.md). Use UI UX Pro Max to check relevant layout, typography, responsive, interaction, and accessibility guidance for each affected screen. Record the checks and accepted choices in the UX handoff. `DESIGN.md` inherits project tokens and owns screen-specific appearance; `EXPERIENCE.md` owns information architecture, behavior, states, and flows. Create browser-viewable `design/page/<pagename>.html` mockups for relevant screens and link them from `design/page/index.html`. Name the delivered paths in the handoff. The two UX documents govern if a mockup differs.

Before handoff, open each affected mockup at desktop and 320px (or the narrower project requirement). Check theme use, readable labels and values, keyboard focus, applicable loading/empty/error states, and horizontal overflow. Record the result and any remaining implementation-only checks. A mockup review is not browser E2E evidence for an implemented app.

Sofia (`bmad-agent-po`) adds the UX documents and page paths to the ticket. `bmad-build` reads those references before implementing the UI and verifies the ticket's UI states and accessibility behavior. Add API and browser E2E coverage where the criterion needs them; a human walkthrough complements the automated evidence.

The UX/UI process ends with one pull request containing the requirement ticket and completed handoff. After validating the UX documents and browser-viewable mockups, commit the ticket and handoff files on a task branch, push it, and open a PR against the intended base. Include the ticket and delivered design paths in the PR. The implementation remains a separate `bmad-build` step after review.

## Component references

Reference reusable fragments from pages with an include marker, for example:

```html
<include src="../components/example-summary.html"></include>
```

`<include>` is a design convention, not native HTML. A page using it must provide a preview loader or build step that resolves the marker, so the delivered page renders its components. Keep the fragment's source in `design/components/` rather than copying its markup into each page.
