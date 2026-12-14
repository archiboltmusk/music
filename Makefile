.PHONY: dev typecheck test dist-mac

dev:
	cd web && pnpm --filter @music/desktop dev

typecheck:
	cd web && pnpm -r typecheck

test:
	cd web && pnpm -r test

dist-mac:
	cd web/desktop && pnpm run dist:mac:arm64
	rm -rf /Applications/Music.app
	cp -R web/desktop/release/mac-arm64/Music.app /Applications/Music.app
	rm -rf web/desktop/release/mac-arm64
