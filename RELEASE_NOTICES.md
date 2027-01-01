# Release and dependency notices

Orqestra-owned software is licensed under the [Apache License 2.0](LICENSE). Third-party components retain their licenses and attribution. The historical, byte-verified rc.13 archive predates this licensing preparation. Newly built packages include the project license and required third-party notices.

Packages include `THIRD_PARTY_NOTICES.txt` for compiled browser assets, individual upstream notices under `notices/`, and `DEPENDENCIES.txt` for the pinned runtime dependencies fetched by `npm ci`. Those registry packages keep their supplied license and notice files. Browser distributions include MIT, ISC, BSD, Apache-2.0 and OFL-1.1 material. The runtime inventory also includes BlueOak-1.0.0 and 0BSD. The existing Scalar notices retain attribution for its modified upstream components. Orqestra's React Flow adapter changes ResizeObserver handling.

The browser inventory was checked against emitted bundle source maps, CSS and font inputs. The build copies original upstream text for installed packages that ship it. Exceptions for omitted files are pinned to the audited versions in the browser inventory. Vercel and Pages builds publish the project license and third-party notices with the compiled site. [Public browser notices](https://orqestra-engine.vercel.app/third-party-notices.txt)

| Package with omitted text | Attribution source |
| --- | --- |
| `@ai-sdk/provider-utils` 5.0.92 | Vercel copyright notice from the matching [AI SDK tag](https://github.com/vercel/ai/blob/%40ai-sdk%2Fprovider-utils%405.0.92/LICENSE). Apache-2.0 terms accompany the distribution. |
| `@headlessui/vue` 1.7.23 | [Tailwind Labs license from the package source commit](https://github.com/tailwindlabs/headlessui/blob/2a46945675c4b52d7b73e1ed612cf70605e2b576/LICENSE). |
| `react-compiler-runtime` 1.0.0 | [React license from the package source commit](https://github.com/facebook/react/blob/5c15c1cd3442f28044217703b5625f98c40042ee/LICENSE). |
| `@scalar/schemas` 0.25.0 and `@scalar/workspace-store` 0.81.2 | The installed Scalar API Reference license matches the [Scalar repository license](https://github.com/scalar/scalar/blob/main/LICENSE) byte for byte. |

Geist and Geist Mono retain their SIL Open Font License text and copyright statements. Runtime tooling does not redistribute PostgreSQL or Redis in the native archive. Review the actual bundle and notice inventory after changes to dependencies or build inputs.
