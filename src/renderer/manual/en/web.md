# Web search and reading pages

Turn web search on for a chat with **Internet** in **Sources** under the input box (or `Ctrl/Cmd+E`). The model then has two tools: **web_search** and **parse_link** (open a page).

In a new chat the search is off unless you chose otherwise. When an answer needs it (news, prices, versions, the weather), **Turn on search and answer again** appears under the last answer: the button switches the search on in this chat and gives the answer as a new version, the earlier one stays. Nothing is searched until you press it.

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

By default the **page is downloaded by Rebox itself**, straight from the site, and handed to the model as Markdown: headings, lists, tables, code and links. PDF, Word, Excel, PowerPoint and EPUB links are read too. Long pages come in parts of up to 36,000 characters, and the model is told how long the whole is: ask it to read to the end when all of it matters.

- **Discussions of Hacker News** are read whole: the question, the points and every comment with its author, set in under the one it answers.
- Only **public sites** are read. Local and private addresses (`localhost`, `192.168.*`) are refused, also after redirects.
- A page download is limited to 5 MB (a document to 50 MB) and uses the right character set (windows-1251 and others).
- If a site refuses a plain download (error 403, 429, 503) or the page has no text because JavaScript builds it (also when only the menus of the site are in its HTML, as on a talk page whose transcript loads later), Rebox opens it in a **hidden, sandboxed browser window**: no access to your chats or logins, an in-memory session wiped afterwards, local addresses blocked, images and media skipped, closed right after reading. The window waits until the page's scripts have finished loading its data (up to about 9 seconds). A transcript with a time stamp on every line comes as paragraphs, each marked with its start (`[00:05] …`). Turn this off with **Open pages that need JavaScript in a hidden browser window**.
- A page behind a captcha is reported, not bypassed.

For Tavily and DeepSeek you can choose **Read webpages → Through the search provider**: the address is then sent to that provider's API. The default, *In this app*, sends it nowhere but to the site.

## Hard cases

Some sites are difficult for any program. What works, tested on real pages:

- **Reddit.** Open a **community** (`https://www.reddit.com/r/programming/`) or a **post** (an address with `/comments/` in it): you get the posts, the text and the comments. The usual way: let the model search ("reddit electron webview"), then open the post links it finds. The `.json` and `old.reddit.com` addresses are closed to programs and give an error. Reddit's own search page opens, but its result list is noisy. A check that Reddit runs before the page can take a few seconds; Rebox waits for it.
- **Long pages and documents.** The model gets about 12 000 characters at a time and continues by itself; you can say "read on" or "read the section about tables". For a long PDF the table you need may be in a later part: name the section or page. A web page is read up to 5 MB and a document (PDF, Word, Excel, PowerPoint, EPUB) up to 50 MB; a larger file is not read from a link: download it and add it to a Knowledge Base ([Attachments and links](#attachments)).
- **Sites with an anti-bot check or a login.** Some open (npm, Medium), some do not (Quora, Glassdoor, Stack Overflow, NYT, G2); a network at home works better than a server or VPN. If the model reports *The site shows an anti-bot check*, ask it for another source: the official documentation, a repository, another article. Pages behind a login show only what is public (X shows the profile header, no posts).
- **Searching well.** Short queries, one topic each; English finds more. `site:github.com name` limits the results to a site (Brave and Bing). An answer of 10 loosely related results for a nonsense query is how Brave works, not a sign that something was found. If the model says the search failed with a reason (for example *429*), the provider's limit was reached: wait a few seconds or choose another provider.
- **Check the numbers.** The model reads what the page says, including a page of another company with the same name. For figures that matter, open the source it names.

## Good to know

- Search results are cached for 5 minutes.
- Working rules ask the model to prefer primary sources and to say what it could not verify; look at the sources it names.
- An empty list now means the provider really found nothing; a failure (a limit, a wrong key) is reported with its reason. See *Hard cases* above for what to try next.
