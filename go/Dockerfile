# Go backend of Recall: a static binary in a distroless image (~15 MB, no shell).
FROM golang:1.24-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/recall ./cmd/recall

FROM gcr.io/distroless/static-debian12:nonroot
LABEL org.opencontainers.image.source=https://github.com/chollak/recall
COPY --from=build /out/recall /recall
EXPOSE 8080
USER nonroot
ENTRYPOINT ["/recall"]
