# Scheduled tasks

A task is a question that Rebox asks **by itself** at the time you choose, and the answer can come to your phone through [Telegram](#telegram). Typical uses: a morning digest of the news you follow, a daily check of a page or a folder, a weekly summary, a reminder that needs a web search.

## How it works

- **Tasks** is pinned above the chats (under **Fragments**). Press **+**, give the task a name, write **what to ask**, and choose **when**: every day, on weekdays, on chosen days of the week, every few hours, or once. Times are those of your computer.
- **Where the task asks** is your choice. **In an existing chat**: the question goes into a chat you pick, so the task works with that chat's model, **web search**, knowledge bases and other tools as you set them (a good way to give a task web search: set up a chat for it once). Tidy too: no new chat per run. **New chat each time**: every run makes a chat named *Task name — date*, tagged `#task` (hidden, but the tag filter finds them); a new chat has the default tools, so **web search is off there**.
- In an existing chat, **Start a new chapter for each run** (on by default) keeps the chat's earlier runs visible as chapters but the model reads only the current question, so it does not get slower and dearer with every run. Switch it off for a task that should continue one conversation ("what changed since last time"). If the chat is in use (an answer is being given in it) when the time comes, the task waits for the next check; if the chat has been deleted, the card and Telegram say so.
- A task can use one of **your copilots**: it then answers in that copilot's way (its prompt, model, tools, skills).
- With **Send the answer to Telegram** the answer goes to your linked Telegram account under the task's name (*⏰ Morning news*). The switch is available when Telegram is connected ([Settings → Telegram](#telegram)). Telegram's answer instructions apply, so the text is short and fits a phone.
- Each card shows the schedule, the next run, and how the last run went (with a link to its chat). **Run now** starts a task at once without changing its schedule; the switch pauses it; **Edit** and **Delete** do what they say.

You can also just ask for it in a chat: the model makes the task after you confirm it (see [Core](#core)).

## What to know

- **Rebox must be running, but its window may be closed.** While there are tasks that are on, reactions, Telegram or the local API, a closed window is only hidden, and the work goes on. On Linux Rebox asks once first. To get the window back: the icon in the dock or the tray, or start Rebox again. **To quit altogether:** Cmd+Q, or *Exit* in the menu of the tray icon, which also shows the next task. The switch *Go on working when the window is closed* is at the bottom of this page and in Settings → General Settings → Work and network, next to *Launch at system startup*: without that one, tasks wait after a restart of the computer until you open Rebox. If a task was due while Rebox was not running or the computer slept, it runs **once** when Rebox is open again (marked *late*), not once for every missed time.
- **One task at a time.** If several are due, they run one after another.
- **No Shell and no file changes.** Nobody is there to confirm, so a task works like a message from Telegram: it keeps only the tools that are read-only (web, reading files, knowledge bases, calculation). The first version has no switch to allow more.
- **A run that takes longer than 20 minutes is stopped** and reported as failed. A failure (no model, network, an error of the provider) is shown on the card and sent to Telegram too.
- A task that runs **once** switches itself off afterwards.
- Tasks are included in a backup together with the copilots.

# Reactions to events

A reaction is a task started by **a message** instead of the clock: a sensor reports a temperature, a server writes an error, a door opens. Rebox listens to an **MQTT** broker and, for each message on a reaction's topic, runs a short chain. The page is **Tasks → On events**.

## The chain

Each step is optional; a reaction needs at least one of the three middle ones.

1. **Before the model (script).** JavaScript that sees the message (`event.payload`, and `event.json` when it is JSON) and decides: `null` — nothing happens; a text — that goes on; `{ send: '…' }` — send this now, without the model; `{ publish: { topic, payload } }` — publish an MQTT message. It also has `state`, an object kept between messages: so "tell me once when it is above 28, and again when it is back below 26" needs no model.
2. **The model.** Only when the message must be understood or explained ("these are server errors; ignore backups; explain the rest in one sentence"). It gets the message as data, in a new chat (or a chat you pick), with one of your copilots if you like.
3. **After the model (script).** Gets the answer as `answer` and decides what goes out, or `null` to stay silent ("only when the answer starts with URGENT").
4. **Where it goes:** your Telegram (*⚡ Name*), a notification of the system, an MQTT topic, or several of them. With none, the result is only shown on the card.

The scripts run in the app's **sandbox**: no files, no network, no programs, two seconds and 32 MB at most. So they run without asking you: what they can do is return a decision, and publishing still goes only to the topics you allowed. **Test on a message** in the editor runs the scripts on a sample (the model is not asked, nothing is sent, the state is not kept) and shows what each step gave, the topics the script got, and what would be refused: a topic not allowed, or one that starts a reaction. The topics read are taken from the broker even when the reaction is not saved yet; values you gave are marked. Several messages, one a line, run one after another with a common `state`, and you can set what it holds at the start: that is how to check a hysteresis or a counter.

**Last runs** (the clock on the card): 20 lines, what came, what was done, what was refused, and when. Runs in a row that did nothing, or were skipped, are one line with a count, so last night's error is not lost under a sensor's messages. The model can look at this journal too, when you ask why a reaction did not work.

## Other topics: if/then/else without the model

A decision often needs more than the message that came: "when the boiler is checked: if the mode is *auto* and it is above 30 degrees, switch the pump on". List those topics in **Also read** (`home/mode`, `home/boiler/temp`, filters too). Rebox listens to them as well and keeps the last message of each; the scripts get them as `topics`:

```js
const mode = topics['home/mode'], temp = topics['home/boiler/temp'];
if (!mode || !temp) return { send: 'no data from the boiler' };
if (mode.payload !== 'auto') return null;
return temp.json.t > 30 ? { publish: { topic: 'home/boiler/pump', payload: 'ON', retain: true } } : null;
```

Each value is `{ payload, json, time, retained }`; a topic with no message yet is missing. With no model in the chain, the same messages always give the same result:

- **The broker's stored (retained) messages are there from the start**, also a setpoint published once a month ago. These topics never start the reaction, and they are not counted as a loop: the reaction may publish to one of them.
- **The values are those of the moment the message came**, not of the moment its turn came in the queue.
- **Right after connecting**, a message waits (at most 1.5 s) until the broker has sent its stored messages, so the script does not decide on a value still on its way. If the broker has not confirmed the subscription to the topics it reads, or refused it, the run ends with an **error**: "not known" is not the same as "no value".
- **An empty message removes a value**, as on the broker. After a reconnection only what the broker keeps counts; `time` is when Rebox got the value. For one kept by the broker (`retained: true`) that is when it connected; how old it really is the broker does not tell. If it matters, let the sensor put the time into its message.
- A filter that holds **more than 100 topics** (or more than 256 KB of text) fails the run instead of deciding on a part of them. At most 10 topics or filters per reaction.
- Keep the topic that starts the reaction narrow (`home/boiler/check`, not `home/#`): Rebox never publishes to a topic that starts a reaction.

You can also ask in a chat: "when the kitchen is above 28 degrees, tell me in Telegram". The model writes the scripts, tries them on a sample, and makes the reaction after you confirm it (see [Core](#core)).

## Connection

**MQTT connection** at the top of the tab. The switch on the right connects and disconnects, with the state beside it; it stays as you left it after a restart. Inside: the broker's address (`mqtt://192.168.1.10:1883` at home, `mqtts://` encrypted, `ws://`/`wss://` through WebSocket), a user and password if the broker wants them (the password is kept encrypted), and **Rebox may publish to**: the topics Rebox may write to, one a line. While that list is empty, Rebox publishes nowhere. It never publishes to a topic that starts a reaction: that would loop.

A second list, **Only after you confirm**, is for topics where a mistake costs something (a lock, the heating): the model in a chat may publish there only after you say yes, each time. A topic in both lists needs the yes. Under the fields, **Published lately** shows the last 30 messages Rebox sent: from where, to which topic, what, and whether it worked.

## MQTT for the model

While the connection works and some topic is in either list, the model in your chats has two tools:

- **mqtt_publish** — sends a message: "switch the fan on", "set the heating to 21". Only to the listed topics; a refusal tells the model which ones it may use.
- **mqtt_read** — the last message on a topic or a filter (`home/+/temp`): a sensor's value, whether the light is on. It reads any topic, also ones no reaction listens to (it then listens for two seconds), and says how old the message is and whether the broker keeps it.

Where it can publish depends on where the request came from:

| From | Free list | Only after you confirm |
|---|---|---|
| A chat in the app | yes | after your yes |
| Telegram, a task, the API | yes | no: nobody is there to confirm |
| The model of a reaction | no | no |

The model of a reaction gets neither tool: a message on a topic should not switch devices through the model. A reaction publishes through its scripts or its MQTT delivery, as before. At most 20 messages a minute per chat, up to 16 KB each; the broker keeps a message (retain) only when the model asks for it.

## What to know

- **Rebox must be running**, as for scheduled tasks; its window may be closed. Messages that come while it is closed are not kept for later, and the messages the broker stored earlier (retained) are skipped on connecting: they are not news.
- **Anyone who can write to the topic writes to the model.** So the model of a reaction gets neither your notes nor your other chats, and never Shell or file changes, unless you switch on **Trust the messages** (notes and other chats; still no Shell).
- **The model runs at most 30 times an hour per reaction**, so a broken sensor cannot spend your money; scripts have no such limit. At most 20 messages wait for the model; more are skipped, and the card says so.
- **Pause between runs** and **Only when the message changes** skip messages before any script runs.
- A failure is shown on the card each time and as a notification once, not for every message.
- Only text messages up to 64 KB are read.
