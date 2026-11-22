# A new worktree has no node version for the asdf shim, and Gradle's codegen dies with 126

**Date**: 2026-11-22
**Category**: build-and-tooling
**Key files**: `package.json`

## Detail

An Android release build in a fresh git worktree fails at `:react-native-track-player:generateCodegenSchemaFromJavaScript` with `Process 'command 'node'' finished with non-zero exit value 126`. The log above it says `No version is set for command node` and lists versions to put in a `.tool-versions`. The asdf shim finds no version because the worktree has none. Set `ASDF_NODEJS_VERSION=<installed version>` for the build, which changes nothing in the repo. The same applies to any native build step that runs node.
