# Serwer „wspólnego grania” — obraz dla platformy na Mini (apps-platform, aplikacja „sesja”).
# Budowa: scripts/deploy-app.sh sesja <sha> <checkout>/sesja
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /sesja .

FROM alpine:3.20
RUN adduser -D -H -u 10001 sesja
COPY --from=build /sesja /usr/local/bin/sesja
USER sesja
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8090/api/zdrowie >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/sesja", "-addr", "0.0.0.0:8090"]
