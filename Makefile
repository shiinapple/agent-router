.PHONY: test package
test:
	node --test --test-timeout=45000 scripts/engine/*.test.mjs

package: test
	sh scripts/package.sh
	unzip -tq dist/agent-router.zip
