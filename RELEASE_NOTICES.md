# Release and dependency notices

The existing Orqestra package metadata declares ISC. This repository has no standalone project license text or copyright notice. Phase 9 preserves the existing metadata and records the gap without selecting or adopting a license. The owner must confirm the intended license and author attribution before authorizing public release.

The internal release candidate includes Orqestra's code, compiled dashboard assets and compiled JavaScript from frontend runtime dependencies. The archive includes DEPENDENCIES.txt, generated from the pinned runtime shrinkwrap. Registry packages installed with npm retain their own bundled notices. React and React DOM, including Scheduler, use the MIT license. The release builder includes the license texts supplied with those three packages for the bundled dashboard code. CSS generation also includes Tailwind base styles under the MIT license, and its supplied notice is included.

The rc.2 website also bundles React Flow and Lucide and self-hosts Geist and Geist Mono. Their supplied MIT, ISC and OFL notices are included under `notices/`. The Orqestra brand artwork is original to this project.

The rc.3 archive bundles Scalar API Reference under its MIT license. The package includes Scalar's license and supplied third-party notices. Scalar is loaded on the API reference route and is not installed as a runtime server dependency.

The landing page is pre-rendered during the existing Vite build and uses native browser controls for interaction. The rc.5 candidate adds no third-party packages or external browser asset hosts.

The archive is an internal candidate for evaluation. Packaging and CI artifacts do not constitute a GitHub Release or registry publication. The release owner must review this notice and any distribution obligations before authorization.
