# ---------------------------------------------------------------------------
# Stage 1: build each layer as a .zip, exactly what you'd upload to AWS
# ---------------------------------------------------------------------------
FROM node:22-alpine AS layers
RUN apk add --no-cache zip
WORKDIR /build

# common-utils layer: npm deps first (cached until package.json changes),
# then our own module, all under nodejs/node_modules
COPY layers/common-utils/package.json common-utils/nodejs/package.json
RUN npm install --omit=dev --no-audit --no-fund --prefix common-utils/nodejs
COPY layers/common-utils/lib/ common-utils/nodejs/node_modules/common-utils/

# hotfix layer: already in the right folder structure
COPY layers/hotfix/ hotfix/

# config-cache-ext layer: a Lambda extension (extensions/ + its code)
COPY layers/config-cache-ext/ config-cache-ext/
RUN chmod +x config-cache-ext/extensions/*

# wrapper layer: an exec wrapper script at /opt/wrapper
COPY layers/wrapper/ wrapper/
RUN chmod +x wrapper/wrapper

RUN mkdir /zips \
 && for l in common-utils hotfix config-cache-ext wrapper; do (cd "$l" && zip -qr "/zips/$l.zip" .); done \
 && ls -lh /zips

# `docker build --target zips --output dist .` exports the zips to ./dist
FROM scratch AS zips
COPY --from=layers /zips/ /

# ---------------------------------------------------------------------------
# Stage 2: do what Lambda does: extract each layer into /opt, in order.
# Later layers overwrite files from earlier ones.
# ---------------------------------------------------------------------------
FROM alpine:3.20 AS opt
ARG LAYERS=""
COPY --from=layers /zips/ /zips/
RUN mkdir -p /layer-opt \
 && for l in $LAYERS; do echo "extracting layer: $l"; unzip -oq "/zips/$l.zip" -d /layer-opt; done

# ---------------------------------------------------------------------------
# Stage 3: the official AWS Lambda Node.js image (includes the Runtime
# Interface Emulator, so it can be invoked locally on port 8080)
# ---------------------------------------------------------------------------
FROM public.ecr.aws/lambda/nodejs:22
ARG FUNCTION
COPY --from=opt /layer-opt/ /opt/
COPY functions/${FUNCTION}/ ${LAMBDA_TASK_ROOT}/
CMD ["index.handler"]
