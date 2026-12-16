FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /lp . \
 && mkdir /data && chown 65532:65532 /data

FROM gcr.io/distroless/static:nonroot
COPY --from=build /lp /lp
COPY --from=build --chown=65532:65532 /data /data
VOLUME /data
EXPOSE 8080
USER nonroot
ENTRYPOINT ["/lp"]
