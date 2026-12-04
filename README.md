# Lambda Layers: local Docker demo (Node.js 22)

Runs entirely locally with the official AWS Lambda Node image (`public.ecr.aws/lambda/nodejs:22`). No AWS account needed.

## Run it
```bash
./demo.sh up        # build and start 4 "functions"
./demo.sh zips      # export the layer zips to ./dist and show what's inside
./demo.sh hello     # function + common-utils layer
./demo.sh report    # second function, same layer; shows how Node resolves modules
./demo.sh patched   # same code + hotfix layer on top (order matters)
./demo.sh nolayer   # same code, no layer -> Cannot find module
./demo.sh opt       # what /opt looks like after the layers are merged
./demo.sh down
```

## Talk track
1. **A layer is just a zip.** `./demo.sh zips`: the zip holds `nodejs/node_modules/...`. Lambda extracts it into `/opt`. The function folders are about 4 KB with no `node_modules`.
2. **Shared code + shared deps.** `hello` and `report` both use `common-utils` (our code) and `dayjs` (npm) from the same layer.
3. **How Node finds it.** `report` prints `NODE_PATH`, which includes `/opt/nodejs/node_modules` (and `/opt/nodejs/node22/node_modules` for version-specific deps). That's why the folder structure inside the zip matters.
4. **Order and overrides.** `hello-patched` has layers `common-utils hotfix`. The hotfix layer contains one file at the same path, so it overwrites that file. Files merge one by one; whole folders aren't replaced.
5. **No layer, no module.** `hello-no-layer` fails with `Runtime.ImportModuleError`.

## Mapping to real AWS
| Here | In AWS |
|---|---|
| `dist/*.zip` | `aws lambda publish-layer-version --zip-file fileb://dist/common-utils.zip` (immutable, versioned ARN) |
| `LAYERS: "common-utils hotfix"` in `compose.yaml` | `Layers: [arn...:common-utils:3, arn...:hotfix:1]` on the function, max 5 |
| `unzip` into `/opt` (Dockerfile stage `opt`) | Done by Lambda on cold start; 250 MB unzipped limit for function + layers |

Not shown locally: publishing and versioning, sharing layers across accounts, size limits.

Gotcha: `require()` resolves layers via `NODE_PATH`. ESM `import` does not use `NODE_PATH`, so this demo uses CommonJS.

## VS Code
Open `lambda-layers-demo.code-workspace` (File > Open Workspace from File, or `code lambda-layers-demo.code-workspace`). The Explorer shows one folder per piece:

- **Demo setup**: Dockerfile, compose.yaml, demo.sh
- **Function: hello** / **Function: report**: the function code only (no node_modules)
- **Layer 1: common-utils** / **Layer 2: hotfix**: layer sources
- **Merged /opt per container (generated)**: run `./demo.sh merged` to refresh. Compare `hello/` and `hello-patched/` to see the hotfix override; `hello-no-layer/` is empty.

`hello-patched` and `hello-no-layer` have no code of their own: they reuse `functions/hello` with a different `LAYERS` list in `compose.yaml`.

Each demo step is also a task: Terminal > Run Task.

## Live mode (auto-rebuild)
`npm run live` (or the VS Code task, which starts automatically when the workspace opens) runs `server/server.js` on http://localhost:8080:
- serves `docs/index.html` with a **Run live** button that invokes the real containers;
- watches `functions/` and `layers/`; on save it rebuilds only the containers that use the changed folder (read from `compose.yaml`), refreshes `merged-opt/`, and re-runs the selected function on the page. About 2 to 3 seconds.

## Extension example: config caching
`settings` (port 9005) uses the `config-cache-ext` layer, which holds a Lambda **extension**: `extensions/config-cache` is started by Lambda as a separate process, registers with the Extensions API, and serves config on `localhost:2773` from an in-memory cache (30 s TTL). On a miss it calls `config-store` (port 9010), a stand-in for SSM Parameter Store with 300 ms of artificial latency.
- `./demo.sh settings` twice: about 350 ms the first time, 1 to 2 ms after that (`source: cache`).
- `./demo.sh store`: how many times the store was actually called.
- Edit `config-store/params.json`: the change only shows up after the TTL expires.

## Wrapper script example
`hello-wrapped` (port 9006) is the `hello` code plus the `wrapper` layer and `AWS_LAMBDA_EXEC_WRAPPER=/opt/wrapper`. Lambda runs `/opt/wrapper` instead of the runtime, passing the runtime command as arguments. The script sets `TZ=Europe/Paris` (reserved in Lambda config) and extra `NODE_OPTIONS`, then `exec`s the runtime. `./demo.sh wrapped` compares its `at` time with `hello`'s and shows the wrapper's log lines.
