.PHONY: dev typecheck test dist-mac

dev:
	cd web && pnpm --filter @music/desktop dev

typecheck:
	cd web && pnpm -r typecheck

test:
	cd web && pnpm -r test

dist-mac:
	cd web/desktop && pnpm run dist:mac:arm64
