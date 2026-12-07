const channelPrefix = "supermicro-console:";

export function enableConsoleSharing(button, getCanvas) {
    if (typeof BroadcastChannel !== "function") return;

    let sharing = null;

    function stop() {
        if (!sharing) return;
        clearInterval(sharing.timer);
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
        let encoding = false;
        const timer = setInterval(() => {
            const canvas = getCanvas();
            if (!canvas) {
                channel.postMessage({ type: "waiting" });
            } else if (!encoding) {
                encoding = true;
                canvas.toBlob(image => {
                    encoding = false;
                    if (image && sharing?.channel === channel) {
                        channel.postMessage({ type: "frame", image });
                    }
                });
            }
        }, 500);

        sharing = { channel, timer };
        button.textContent = "Stop sharing";
        window.open(view, "_blank", "noopener,noreferrer");
    });

    window.addEventListener("pagehide", stop);
}

export function watchConsole(status, screen) {
    const key = location.hash.slice(1);
    if (typeof BroadcastChannel !== "function" || !/^[0-9a-f]{32}$/.test(key)) {
        status.textContent = "Open this view from the console’s Share view button.";
        return;
    }

    const channel = new BroadcastChannel(channelPrefix + key);
    let frameUrl = null;
    function clearFrame() {
        if (frameUrl) URL.revokeObjectURL(frameUrl);
        frameUrl = null;
        screen.hidden = true;
        screen.removeAttribute("src");
    }

    channel.onmessage = ({ data }) => {
        if (data?.type === "frame" && data.image instanceof Blob) {
            if (frameUrl) URL.revokeObjectURL(frameUrl);
            frameUrl = URL.createObjectURL(data.image);
            screen.src = frameUrl;
            screen.hidden = false;
            status.textContent = "Live · Read only";
        } else if (data?.type === "waiting") {
            clearFrame();
            status.textContent = "Waiting for the console to connect…";
        } else if (data?.type === "ended") {
            clearFrame();
            status.textContent = "Sharing ended.";
            channel.close();
        }
    };

    window.addEventListener("pagehide", () => {
        clearFrame();
        channel.close();
    });
}
