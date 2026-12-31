# npm-release.mk — npm package for a GitHub release (vendorable)
#
# Packs a JavaScript package into the .tgz that `npm install -g <file or
# URL>` and `bun add -g` take, for a release on GitHub. Nothing goes to
# the npm registry.
#   make release-all         clean, pack, write the checksum, list
#   make show-releases       list what was built
#   make release-clean       remove what was built
#
# Plus the GitHub release lifecycle (tag, publish, unpublish, untag), from
# gh-release.mk (vendor it beside this file; included below).
#
# The version is the one in package.json. Point version.mk at it, before
# the includes, so that `make tag` names the same one:
#   VERSION_CMD := node -p "require('./package.json').version"
#   (a repo with Bun only: bun -p "require('./package.json').version")
#
# Settings:
#   PACKAGE_DIR        Directory of package.json. Default: .
#   PACK_WITH          npm or bun. Default: npm. Both pack the same files:
#                      what "files" in package.json names, and the README
#                      and LICENSE in PACKAGE_DIR.
#   RELEASE_ROOT       Output directory. Default: releases
#   RELEASE_CHECKSUM   Checksum flavor, shaN form. Default: sha256

_HIDE ?= _

PACKAGE_DIR      ?= .
PACK_WITH        ?= npm
RELEASE_ROOT     ?= releases
RELEASE_CHECKSUM ?= sha256

$(_HIDE)PACK_npm := npm pack --pack-destination
$(_HIDE)PACK_bun := bun pm pack --destination

.PHONY: release-all show-releases release-clean

release-all: release-clean
	$(if $($(_HIDE)PACK_$(PACK_WITH)),,$(error PACK_WITH is npm or bun, not '$(PACK_WITH)'))
	@mkdir -p $(RELEASE_ROOT)
	@cd $(PACKAGE_DIR) && $($(_HIDE)PACK_$(PACK_WITH)) "$(abspath $(RELEASE_ROOT))"
	@cd $(RELEASE_ROOT) && for f in *.tgz; do shasum -a $(patsubst sha%,%,$(RELEASE_CHECKSUM)) "$$f" > "$$f.$(RELEASE_CHECKSUM)" || exit 1; done
	@$(MAKE) --no-print-directory show-releases

show-releases:
	@ls -lA $(RELEASE_ROOT)

release-clean:
	@rm -f $(RELEASE_ROOT)/*.tgz $(RELEASE_ROOT)/*.tgz.*

# ── Release lifecycle: gh-release.mk ──────────────────────────
# Artifacts publish uploads: the package and its checksum. Plain globs: with
# nothing built, gh fails on them instead of making a release with no files.
GH_ASSETS ?= $(RELEASE_ROOT)/*.tgz $(RELEASE_ROOT)/*.tgz.$(RELEASE_CHECKSUM)

$(_HIDE)NPM_RELEASE_DIR := $(dir $(lastword $(MAKEFILE_LIST)))
$(if $(wildcard $($(_HIDE)NPM_RELEASE_DIR)gh-release.mk),,$(error npm-release.mk needs gh-release.mk beside it ($($(_HIDE)NPM_RELEASE_DIR)) - vendor both))
include $($(_HIDE)NPM_RELEASE_DIR)gh-release.mk
