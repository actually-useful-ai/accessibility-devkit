# Third-party notices

Accessibility Devkit is MIT-licensed. The browser packages also use the following direct runtime dependencies under their own licenses.

| Dependency                                                                              | Used by      | License | Purpose                                          |
| --------------------------------------------------------------------------------------- | ------------ | ------- | ------------------------------------------------ |
| [`axe-core`](https://github.com/dequelabs/axe-core) 4.14.x                              | `audit`      | MPL-2.0 | Browser accessibility rules engine               |
| [`eslint-plugin-jsx-a11y`](https://github.com/jsx-eslint/eslint-plugin-jsx-a11y) 6.10.x | `audit`      | MIT     | Recommended JSX accessibility lint configuration |
| [`focus-trap`](https://github.com/focus-trap/focus-trap) 8.2.x                          | `components` | MIT     | Focus containment for modal interaction patterns |

The color-vision simulation in `accommodations` uses transform coefficients derived from [`@bjornlu/colorblind`](https://github.com/bluwy/colorblind) 1.0.3 (MIT), applied in linear light. The package is no longer a dependency. The tritanopia simulation uses the Brettel 1997 parameters published in [libDaltonLens](https://github.com/DaltonLens/libDaltonLens) (public domain). Golden fixtures protect the public simulation behavior. Simulation remains a design-review aid and is never treated as proof of individual perception or CVI access.

The Node CLI has no browser runtime. For live URLs, documentation points to `@axe-core/cli` rather than embedding Playwright or WebDriver.

Complete license texts for installed dependencies remain available in their distributed packages and upstream repositories. Run `pnpm licenses list --prod` in this workspace to inspect the resolved dependency graph.
