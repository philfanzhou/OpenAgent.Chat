FROM node:22-alpine AS frontend
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY index.html tsconfig.json vite.config.ts ./
COPY public public
COPY src src
RUN pnpm build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY server/Chat.csproj ./
RUN dotnet restore Chat.csproj
COPY server/ ./
RUN dotnet publish Chat.csproj -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out/ ./
COPY --from=frontend /src/dist/ ./wwwroot/
RUN mkdir -p /home/app/grants && chown "$APP_UID" /home/app/grants && chmod 700 /home/app/grants
USER $APP_UID
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["dotnet", "Chat.dll", "--health-check"]
ENTRYPOINT ["dotnet", "Chat.dll"]
