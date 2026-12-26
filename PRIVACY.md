# Privacy and Public-Release Notes

This document describes the data handling of the AI Price Analyzer Chromium extension and its public source repository.

## What the extension reads

- Model names and pricing fields exposed by a configured station page or endpoint.
- Data returned by a configured same-origin or cross-origin pricing endpoint when the station permits it.
- Public OpenRouter model metadata from `https://openrouter.ai/api/v1/models`.
- Public USD/CNY rates from ExchangeRate-API (`open.er-api.com`) or, if unavailable, Frankfurter (`api.frankfurter.dev`).
- Station data, including optional top-up offers, using the browser session or configured credentials when the station requires authentication.

## What the extension stores

- Station configuration and collection settings in extension local storage.
- Collected pricing snapshots and comparison state in IndexedDB.
- Optional station credentials in the browser extension storage area selected by the extension.
- The original prices and collection details of offers you choose to watch, in local storage. Pasted per-request usage for bill estimates is not saved.
- Cached public reference data and matching preferences.

The project does not operate a server-side account or analytics service. Collected data and credentials are not uploaded to an AI Price Analyzer server.

## What is not included in this repository

Do not commit or publish:

- API keys, access tokens, cookies, authorization headers, or session exports;
- private pricing responses or account-specific URLs;
- screenshots containing account identifiers or private data;
- local editor, operating-system, machine-specific, or browser-profile files.

Before opening an issue or pull request, replace private response values with a small sanitized structure or a synthetic example.

## Network permissions

The content and page bridge scripts match `<all_urls>` and run at document start where the browser permits them, including on pages outside the configured station list. The page bridge can observe fetch and XHR responses and temporarily hold matching pricing data in page memory. The extension requests station data according to the station configuration.

Other requests include public reference and exchange-rate lookups, GitHub plugin and update checks, and usage sync with the local magpie gateway. If you enable AI-assisted matching, model names and candidate information are sent to the model service you configure. Review the privacy policies of the services you use.

## Station check-in

Check-in is user-initiated from the dashboard or popup; the optional auto check-in alarm only runs for stations where the user enabled it. The request is sent to the station's own daily-reward API with the station's existing browser cookies or a credential the user configured. Check-in records stay in extension local storage and are not sent to an AI Price Analyzer server.

## Limitations

This is a technical repository statement, not legal advice. Browser extensions, visited sites, network providers, and station operators may have independent logging or telemetry outside this project's control.
