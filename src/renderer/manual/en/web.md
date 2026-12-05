# Web search and reading pages

Turn web search on for a chat with the **globe** in the input box (or `Ctrl/Cmd+E`). The model then has two tools: **web_search** and **parse_link** (open a page).

## Choose a search provider

**Settings → Web Search → Search Provider**:

| Provider | Needs | Reads pages? |
|---|---|---|
| **Bing (free)** | nothing; may have limits | yes, in Rebox |
| **Brave Search** | API key | yes, in Rebox |
| **Tavily** | API key | its own reader or in Rebox |
| **DeepSeek** | your DeepSeek key (or the key of the DeepSeek model provider); billed per request | its own reader or in Rebox |
| **BoCha**, **Querit** | API key | yes, in Rebox |

If a key is missing, Rebox tells you in the chat and links to the setting.

## Reading pages

By default the **page is downloaded by Rebox itself**, straight from the site, and handed to the model as Markdown: headings, lists, tables, code and links. PDF, Word, Excel, PowerPoint and EPUB links are read too. Long pages come in parts.

- Only **public sites** are read. Local and private addresses (`localhost`, `192.168.*`) are refused, also after redirects.
- A download is limited to 5 MB and uses the right character set (windows-1251 and others).
- If a site refuses a plain download (error 403, 429, 503) or the page has no text because JavaScript builds it, Rebox opens it in a **hidden, sandboxed browser window**: no access to your chats or logins, an in-memory session wiped afterwards, local addresses blocked, images and media skipped, closed right after reading. Turn this off with **Open pages that need JavaScript in a hidden browser window**.
- A page behind a captcha is reported, not bypassed.

For Tavily and DeepSeek you can choose **Read webpages → Through the search provider**: the address is then sent to that provider's API. The default, *In this app*, sends it nowhere but to the site.

## Good to know

- Search results are cached for 5 minutes.
- Working rules ask the model to prefer primary sources and to say what it could not verify; look at the sources it names.
- "No search results" usually means the provider has a limit: choose another one.
