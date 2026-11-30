# UX theme foundation

Copy this template to `docs/UX_THEME_FOUNDATION.md` in the project and fill in its visual contract. Configure it from the current project's PRD, brand assets, user research, platform, and accessibility needs before the first UI handoff. Until then, the theme is **unconfigured**; a previous project's colors, fonts, and screen layouts are examples, not defaults.

## Decisions to record for this project

| Decision | Record when the project has UI |
| --- | --- |
| Audience and platforms | Primary users, languages, supported devices, and the narrowest required viewport. |
| Brand and typography | Approved font family and fallbacks; heading, body, label, and supporting-text hierarchy. |
| Visual roles | Canvas, surfaces, primary text, muted text, borders, primary action, focus, and semantic status roles. Record token names and the stylesheet or design-system path that owns their values. |
| Components | Control and panel shapes, minimum target size, labels, errors, and status treatment. |
| Accessibility | Contrast target, keyboard and focus behavior, text scaling, and language-specific text layout. |
| Reference | A browser-viewable theme preview or other reviewed design-system reference, with its path. |

Record chosen values and their source here. Keep the tokens in one shared stylesheet or the selected application design system; link to it instead of copying values into each ticket. When a brand or platform changes, update this contract and the affected UX handoffs together.

## Use in each UI requirement

Read the ticket first, then [DESIGN_STANDARD.md](DESIGN_STANDARD.md), this foundation, and [VISUAL_UX_CONSTRAINTS.md](VISUAL_UX_CONSTRAINTS.md). `DESIGN.md` inherits the project tokens and records only screen-specific visual decisions. `EXPERIENCE.md` records information architecture, flow, states, interaction, and accessibility without redefining visual tokens. Mockups use the shared theme and add page styles only for their task-specific layout. Check rendered pages at desktop and 320px, or at a narrower project-required width, before handoff.

The ticket and PRD define product behavior, data sources, authorization, and side effects. A theme or mockup cannot add facts, actions, or completion states beyond those requirements.
