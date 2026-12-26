# gh-glance

Watch GitHub activity in a narrow terminal pane.

[![CI](https://github.com/juan294/gh-glance/actions/workflows/ci.yml/badge.svg?branch=develop&event=push)](https://github.com/juan294/gh-glance/actions/workflows/ci.yml?query=branch%3Adevelop+event%3Apush)
[![npm version](https://img.shields.io/npm/v/gh-glance)](https://www.npmjs.com/package/gh-glance)
[![MIT license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![CodeQL](https://github.com/juan294/gh-glance/actions/workflows/codeql.yml/badge.svg?branch=develop)](https://github.com/juan294/gh-glance/actions/workflows/codeql.yml)

Keep Actions, issues, pull requests, and available security alerts beside your editor. The dashboard picks up the GitHub repository from the current directory and uses the account already selected in the GitHub CLI.

<a href="https://chapa.thecreativetoken.com/u/juan294"><img src="https://chapa.thecreativetoken.com/u/juan294/badge.svg" alt="Juan González’s Chapa impact badge" width="100%" /></a>

## Get started

Install on macOS or Linux with Homebrew, or run `npm install -g gh-glance` with Node.js 22 or newer. You also need the [GitHub CLI](https://cli.github.com/) version 2.20 or newer.

```sh
brew install juan294/tap/gh-glance
gh auth status
```

If needed, sign in with `gh auth login`. From a local checkout, run `gh-glance`. Use the number keys to switch tabs, `r` to check again, `?` for help, and Enter to open the selected item. gh-glance checks npm once a day for a newer version and says so in the footer. Press `U` to [read about it and copy the upgrade command](docs/user-manual.md#checking-for-updates), or set `GH_GLANCE_UPDATES=off` to turn the check off.

## Documentation

- [Terminal preview, usage, and keybindings](docs/user-manual.md)
- [GitHub Enterprise and managed accounts](docs/user-manual.md#github-enterprise-and-emu)
- [Configuration and troubleshooting](docs/user-manual.md#configuration)
- [Contributing](CONTRIBUTING.md) and [security](SECURITY.md)

## License

[MIT](LICENSE)
