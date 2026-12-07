FROM node:24-alpine AS builder

RUN apk update && \
    apk add --no-cache git ffmpeg wget curl bash openssl

LABEL version="2.3.1" description="Api to control whatsapp features through http requests." 
LABEL maintainer="Davidson Gomes" git="https://github.com/DavidsonGomes"
LABEL contact="contato@evolution-api.com"

WORKDIR /evolution

COPY ./package*.json ./
COPY ./tsconfig.json ./
COPY ./tsup.config.ts ./

RUN npm ci --silent

# Klozzer: repassa o historico de chamadas do WhatsApp (callLogAction) como
# evento CALL com status 'call_log'. O build FALHA se a Baileys nao for a
# conferida (7.0.0-rc.9). Origem: klozzer-v2/infra/evolution-chamadas.
COPY ./Docker/klozzer/patch-chamadas.mjs /opt/klozzer/patch-chamadas.mjs
RUN node /opt/klozzer/patch-chamadas.mjs /evolution/node_modules/baileys

# Klozzer: confirma (ack) a estrofe <status> que o WhatsApp manda solta desde
# set/2026. Sem isso o servidor derruba o número a cada ~50 min e ele fica
# "open" sem receber nada (a zumbi). Baileys #2858 / Evolution #2778. O build
# FALHA se a Baileys nao for a 7.0.0-rc.9 ou se a ancora nao bater.
COPY ./Docker/klozzer/patch-status-ack.mjs /opt/klozzer/patch-status-ack.mjs
RUN node /opt/klozzer/patch-status-ack.mjs /evolution/node_modules/baileys

# Klozzer: no PAREAMENTO, pede o historico completo LIMITADO por dias e tamanho
# (fullSyncDaysLimit/fullSyncSizeMbLimit do WAProto). Liga com
# KLOZZER_HISTORICO_DIAS (0 ou ausente = como era) e KLOZZER_HISTORICO_MB (padrao
# 200). O build FALHA se a Baileys nao for a 7.0.0-rc.9 ou se ancora nao bater.
COPY ./Docker/klozzer/patch-historico-dias.mjs /opt/klozzer/patch-historico-dias.mjs
RUN node /opt/klozzer/patch-historico-dias.mjs /evolution/node_modules/baileys

COPY ./src ./src
COPY ./public ./public
COPY ./prisma ./prisma
COPY ./manager ./manager
COPY ./.env.example ./.env
COPY ./runWithProvider.js ./

COPY ./Docker ./Docker

RUN chmod +x ./Docker/scripts/* && dos2unix ./Docker/scripts/*

RUN ./Docker/scripts/generate_database.sh

RUN npm run build

FROM node:24-alpine AS final

RUN apk update && \
    apk add tzdata ffmpeg bash openssl

ENV TZ=America/Sao_Paulo
ENV DOCKER_ENV=true

WORKDIR /evolution

COPY --from=builder /evolution/package.json ./package.json
COPY --from=builder /evolution/package-lock.json ./package-lock.json

COPY --from=builder /evolution/node_modules ./node_modules
COPY --from=builder /evolution/dist ./dist
COPY --from=builder /evolution/prisma ./prisma
COPY --from=builder /evolution/manager ./manager
COPY --from=builder /evolution/public ./public
COPY --from=builder /evolution/.env ./.env
COPY --from=builder /evolution/Docker ./Docker
COPY --from=builder /evolution/runWithProvider.js ./runWithProvider.js
COPY --from=builder /evolution/tsup.config.ts ./tsup.config.ts

ENV DOCKER_ENV=true

EXPOSE 8080

ENTRYPOINT ["/bin/bash", "-c", ". ./Docker/scripts/deploy_database.sh && npm run start:prod" ]
