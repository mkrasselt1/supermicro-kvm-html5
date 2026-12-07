const channelPrefix = "supermicro-console:";

export function publishConsoleFrames(channel, getCanvas, shouldPublish = () => true) {
    let running = true;
    let encoding = false;
    const timer = setInterval(() => {
        if (!shouldPublish()) return;
        const canvas = getCanvas();
        if (!canvas) {
            channel.postMessage({ type: "waiting" });
        } else if (!encoding) {
            encoding = true;
            canvas.toBlob(image => {
                encoding = false;
                if (running && image) channel.postMessage({ type: "frame", image });
            });
        }
    }, 500);

    return () => {
        running = false;
        clearInterval(timer);
    };
}

export function displayConsoleFrames(screen) {
    let frameUrl = null;
    return image => {
        if (frameUrl) URL.revokeObjectURL(frameUrl);
        frameUrl = image ? URL.createObjectURL(image) : null;
        screen.hidden = !frameUrl;
        if (frameUrl) screen.src = frameUrl;
        else screen.removeAttribute("src");
    };
}

export function enableConsoleSharing(button, getCanvas) {
    if (typeof BroadcastChannel !== "function") return () => {};

    let sharing = null;

    function stop() {
        if (!sharing) return;
        sharing.stopFrames();
        sharing.channel.postMessage({ type: "ended" });
        sharing.channel.close();
        sharing = null;
        button.textContent = "Share view";
    }

    button.hidden = false;
    button.addEventListener("click", () => {
        if (sharing) {
            stop();
            return;
        }

        const bytes = crypto.getRandomValues(new Uint8Array(16));
        const key = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
        const view = new URL("watch.html", location.href);
        view.hash = key;

        const channel = new BroadcastChannel(channelPrefix + key);
        sharing = { channel, stopFrames: publishConsoleFrames(channel, getCanvas) };
        button.textContent = "Stop sharing";
        window.open(view, "_blank", "noopener,noreferrer");
    });

    window.addEventListener("pagehide", stop);
    return stop;
}

export function watchConsole(status, screen) {
    const key = location.hash.slice(1);
    if (typeof BroadcastChannel !== "function" || !/^[0-9a-f]{32}$/.test(key)) {
        status.textContent = "Open this view from the console’s Share view button.";
        return;
    }

    const channel = new BroadcastChannel(channelPrefix + key);
    const display = displayConsoleFrames(screen);

    channel.onmessage = ({ data }) => {
        if (data?.type === "frame" && data.image instanceof Blob) {
            display(data.image);
            status.textContent = "Live · Read only";
        } else if (data?.type === "waiting") {
            display(null);
            status.textContent = "Waiting for the console to connect…";
        } else if (data?.type === "ended") {
            display(null);
            status.textContent = "Sharing ended.";
            channel.close();
        }
    };

    window.addEventListener("pagehide", () => {
        display(null);
        channel.close();
    });
}
