# Use Node.js 26 LTS

Status **Accepted**, 2026-12-08. The project operator approved the change from Node.js 24 to 26.

Use Node.js 26.14.0 for local development and CI, Node.js 26 type definitions in all three packages, and the managed `nodejs26.x` ARM64 runtime on Amazon Linux 2023 for both planned Lambda functions. Node.js 26 is LTS and AWS lists the managed runtime as supported. This keeps a single major version across development, CI, and deployment.

The Phase 1 CDK implementation must select this runtime. Verify compatibility with the Phase 1 bundle and synth tests and the later encoder benchmark. To roll back before deployment, revert the runtime pin, package engines and types, associated lockfiles, and the specification together.

[Node.js release status](https://nodejs.org/en/about/previous-releases) · [AWS Lambda runtimes](https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html)
