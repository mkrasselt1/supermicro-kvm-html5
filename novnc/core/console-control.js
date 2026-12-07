import { displayConsoleFrames, publishConsoleFrames } from "./console-share.js";

const channelName = "supermicro-console-control";
const requestTimeout = 30_000;

export function coordinateConsole(startConsole, stopConsole, getCanvas) {
    const status = document.getElementById("status");
    const notice = document.getElementById("control_notice");
    const controllerTools = document.getElementById("controller_tools");
    const observerTools = document.getElementById("observer_tools");
    const requestTools = document.getElementById("control_request");
    const observerScreen = document.getElementById("observer_screen");
    const display = displayConsoleFrames(document.getElementById("observer_image"));
    const take = document.getElementById("take_control");
    const ask = document.getElementById("request_control");

    function showRole(controller) {
        controllerTools.hidden = !controller;
        observerTools.hidden = controller;
        observerScreen.hidden = controller;
        document.getElementById("screen").hidden = !controller;
        if (!controller) {
            document.getElementById("vm_panel").style.display = "none";
            document.getElementById("power_status").textContent = "";
            status.className = "";
            status.textContent = "Read only";
        }
    }

    if (!navigator.locks || typeof BroadcastChannel !== "function") {
        showRole(true);
        startConsole(false);
        return;
    }

    const channel = new BroadcastChannel(channelName);
    let releaseLock = null;
    let yielding = false;
    let closing = false;
    let claiming = false;
    let outgoing = null;
    let incoming = null;
    let stopFrames = null;
    let watchUntil = 0;

    function announceObserver() {
        if (!releaseLock && !closing) channel.postMessage({ type: "watch" });
    }

    function clearIncoming() {
        if (incoming) clearTimeout(incoming.timer);
        incoming = null;
        requestTools.hidden = true;
    }

    function clearOutgoing() {
        if (outgoing) clearTimeout(outgoing.timer);
        outgoing = null;
        ask.disabled = false;
    }

    async function claim(wait = false) {
        if (releaseLock || claiming || closing) return;
        claiming = true;
        take.disabled = true;
        ask.disabled = true;
        const abort = new AbortController();
        const timer = wait ? setTimeout(() => abort.abort(), requestTimeout) : null;
        try {
            const options = wait ? { signal: abort.signal } : { ifAvailable: true };
            await navigator.locks.request(channelName, options, async lock => {
                clearTimeout(timer);
                claiming = false;
                take.disabled = false;
                ask.disabled = false;
                if (!lock) {
                    showRole(false);
                    announceObserver();
                    return;
                }

                const held = new Promise(resolve => { releaseLock = resolve; });
                notice.textContent = "";
                display(null);
                showRole(true);
                channel.postMessage({ type: "controller" });
                stopFrames = publishConsoleFrames(channel, getCanvas, () => Date.now() < watchUntil);
                startConsole(wait);
                await held;
            });
        } catch (error) {
            if (error.name !== "AbortError") throw error;
            claiming = false;
            take.disabled = false;
            ask.disabled = false;
            notice.textContent = "The current tab did not release control. Close it and try again.";
        } finally {
            clearTimeout(timer);
        }
    }

    async function relinquish() {
        if (!releaseLock || yielding) return;
        yielding = true;
        stopFrames();
        clearIncoming();
        showRole(false);
        notice.textContent = "Handing off control…";
        try {
            await stopConsole();
        } finally {
            const release = releaseLock;
            releaseLock = null;
            yielding = false;
            watchUntil = 0;
            release();
            notice.textContent = "";
            announceObserver();
        }
    }

    take.addEventListener("click", () => {
        clearOutgoing();
        notice.textContent = "Taking control…";
        void claim(true);
        channel.postMessage({ type: "take" });
    });

    ask.addEventListener("click", () => {
        const id = crypto.randomUUID();
        outgoing = {
            id,
            timer: setTimeout(() => {
                clearOutgoing();
                notice.textContent = "Control request expired.";
            }, requestTimeout),
        };
        ask.disabled = true;
        notice.textContent = "Control requested. Waiting up to 30 seconds.";
        channel.postMessage({ type: "request", id, expires: Date.now() + requestTimeout });
    });

    document.getElementById("allow_control").addEventListener("click", () => {
        if (!incoming || Date.now() >= incoming.expires) {
            clearIncoming();
            return;
        }
        channel.postMessage({ type: "allow", id: incoming.id });
        void relinquish();
    });

    document.getElementById("deny_control").addEventListener("click", () => {
        if (incoming) channel.postMessage({ type: "deny", id: incoming.id });
        clearIncoming();
    });

    channel.addEventListener("message", ({ data }) => {
        switch (data?.type) {
            case "controller":
                announceObserver();
                break;
            case "watch":
                if (releaseLock) watchUntil = Date.now() + 20_000;
                break;
            case "frame":
                if (!releaseLock && data.image instanceof Blob) display(data.image);
                break;
            case "waiting":
                if (!releaseLock) display(null);
                break;
            case "take":
                if (incoming) channel.postMessage({ type: "deny", id: incoming.id });
                void relinquish();
                break;
            case "request":
                if (!releaseLock || yielding || Date.now() >= data.expires) break;
                if (incoming) {
                    channel.postMessage({ type: "deny", id: data.id });
                    break;
                }
                incoming = { ...data, timer: setTimeout(clearIncoming, data.expires - Date.now()) };
                requestTools.hidden = false;
                break;
            case "allow":
            case "deny":
                if (!outgoing || outgoing.id !== data.id) break;
                clearOutgoing();
                if (data.type === "allow") {
                    notice.textContent = "Taking control…";
                    void claim(true);
                } else {
                    notice.textContent = "Control request declined.";
                }
                break;
        }
    });

    const watchTimer = setInterval(announceObserver, 5000);
    window.addEventListener("pagehide", () => {
        closing = true;
        clearInterval(watchTimer);
        clearOutgoing();
        display(null);
        void relinquish();
        channel.close();
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted) location.reload();
    });
    void claim();
}
