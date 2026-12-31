# For maintainers: release the tool. To install, use or test it, no make is
# needed: see reader-path/README.md.
#
#   1. Set the version in reader-path/package.json, by pull request.
#   2. On main: make release-all && make tag && make publish NOTES=<file>
# DRYRUN=yes shows what tag and publish would do.
PROJECT     := reader-path
PACKAGE_DIR := reader-path
VERSION_CMD := node -p "require('./reader-path/package.json').version"

include mk/snippets/version.mk
include mk/snippets/npm-release.mk
include mk/snippets/snippets.mk
include mk/snippets/help.mk
.DEFAULT_GOAL := help

##@ Release
release-all: ## Pack the tool into releases/, with a checksum file
tag: ## Create and push the release tag
publish: ## Make the GitHub release from the tag and releases/ (NOTES=<file>)
unpublish: ## Delete a GitHub release (TAG=vX.Y.Z)
untag: ## Delete a release tag, here and on GitHub (TAG=vX.Y.Z)
