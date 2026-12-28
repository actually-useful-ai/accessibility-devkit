# Why Not Overlays?

Accessibility overlay widgets are third-party tools that inject a toolbar or widget onto a website, offering users controls for things like font size, contrast, and cursor size. While they appear to offer a quick fix, the accessibility community has reached a strong consensus that they are not a substitute for proper, code-level accessibility work.

## The Problem with Overlays

Overlays attempt to fix accessibility issues at the presentation layer, after the page has already been rendered. This approach has several fundamental limitations.

**They cannot reliably fix structural issues.** A script can inject headings, labels, or ARIA into a page, but it has to guess what the author meant: which text is a heading, what an unlabeled icon does, what an image shows. When the guess is wrong, a screen reader announces the wrong structure with full confidence. The people who know the intent are the ones who write the source.

**They can interfere with assistive technology.** Users who rely on screen readers, switch devices, or voice control software have already configured their own tools to work the way they need. An overlay that modifies the page's behavior can conflict with these settings, making the experience worse, not better.

**They create a false sense of compliance.** Overlays are often marketed as a way to achieve WCAG compliance. In practice, they cannot guarantee compliance because they cannot address the full range of WCAG success criteria, many of which require changes to the underlying code and content.

**They add performance overhead.** Overlays inject additional JavaScript into the page, which can slow down load times and introduce new bugs, particularly on mobile devices.

## The Alternative: A Layered Approach

The `accessibility-devkit` advocates for a layered approach that addresses accessibility at every stage of the development lifecycle.

| Layer                     | What It Does                                             | Tools                                                                             |
| ------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Portable checks**       | Finds source-supported issues and lists manual review.   | `@accessibility-devkit/core`, `@accessibility-devkit/cli`, and the Python package |
| **Testing & Auditing**    | Catches rendered violations during development and CI.   | `@accessibility-devkit/audit` (axe-core, eslint-plugin-jsx-a11y)                  |
| **Components & Patterns** | Provides structurally sound interaction building blocks. | `@accessibility-devkit/components` (focus trap, skip link, live region)           |
| **Focused utilities**     | Applies explicit preferences and interaction helpers.    | `accommodations`, `motor`, `cognitive`, `language`, `media`, and `motion`         |

This approach ensures that accessibility is built into the foundation of the application, rather than being painted on top.

## Further Reading

- The [Overlay Fact Sheet](https://overlayfactsheet.com/en/) collects statements from accessibility practitioners and disabled people about overlays.
- The [Web Almanac accessibility chapter](https://almanac.httparchive.org/en/2025/accessibility) measures the state of web accessibility across millions of sites, including overlay use.
- [The WebAIM Million](https://webaim.org/projects/million/) tracks detectable failures on the top million home pages each year.
