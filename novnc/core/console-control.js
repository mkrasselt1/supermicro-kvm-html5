import { displayConsoleFrames } from "./console-share.js";

export function coordinateConsole(wsUrl, startConsole, stopConsole, getCanvas) {
    const status = document.getElementById("status");
    const notice = document.getElementById("control_notice");
    const controllerTools = document.getElementById("controller_tools");
    const observerTools = document.getElementById("observer_tools");
    const requestTools = document.getElementById("control_request");
    const observerScreen = document.getElementById("observer_screen");
    const showFrame = displayConsoleFrames(document.getElementById("observer_image"));
    const take = document.getElementById("take_control");
    const ask = document.getElementById("request_control");

    const controlUrl = new URL("/console/control", wsUrl);
    let socket;
    let controller = false;
    let encoding = false;
    let hasObservers = false;
    let reconnectTimer;
    let stoppedConsole = Promise.resolve();

    function showObserver() {
        if (controller) stoppedConsole = stopConsole();
        controller = false;
        controllerTools.hidden = true;
        observerTools.hidden = false;
        requestTools.hidden = true;
        observerScreen.hidden = false;
        document.getElementById("screen").hidden = true;
        document.getElementById("vm_panel").style.display = "none";
        document.getElementById("power_status").textContent = "";
        status.className = "";
        status.textContent = "Read only";
        ask.disabled = false;
        take.disabled = false;
    }

    function send(action) {
        if (socket?.readyState !== WebSocket.OPEN) return false;
        socket.send(action);
        return true;
    }

    function connect() {
        const connection = new WebSocket(controlUrl, "binary");
        socket = connection;
        connection.addEventListener("message", async ({ data }) => {
            if (socket !== connection) return;
            if (data instanceof Blob) {
                if (!controller) showFrame(data);
                return;
            }
            const message = JSON.parse(data);
            switch (message.type) {
                case "controller":
                    controller = true;
                    controllerTools.hidden = false;
                    observerTools.hidden = true;
                    observerScreen.hidden = true;
                    document.getElementById("screen").hidden = false;
                    showFrame(null);
                    notice.textContent = "";
                    await stoppedConsole;
                    if (socket === connection && controller) {
                        startConsole(message.token, message.renew);
                    }
                    break;
                case "observer":
                    showObserver();
                    notice.textContent = "";
                    break;
                case "viewers":
                    hasObservers = message.present;
                    break;
                case "request":
                    requestTools.hidden = false;
                    break;
                case "clear-request":
                    requestTools.hidden = true;
                    break;
                case "expired":
                case "denied":
                case "busy":
                    ask.disabled = false;
                    notice.textContent = {
                        expired: "Control request expired.",
                        denied: "Control request declined.",
                        busy: "Another control request is pending.",
                    }[message.type];
                    break;
            }
        });
        connection.addEventListener("close", () => {
            if (socket !== connection) return;
            showObserver();
            showFrame(null);
            ask.disabled = true;
            take.disabled = true;
            status.textContent = "Reconnecting to viewer…";
            reconnectTimer = setTimeout(connect, 1000);
        });
    }

    take.addEventListener("click", () => {
        if (send("take")) {
            notice.textContent = "Taking control…";
            take.disabled = true;
        }
    });
    ask.addEventListener("click", () => {
        if (send("request")) {
            ask.disabled = true;
            notice.textContent = "Control requested. Waiting up to 30 seconds.";
        }
    });
    document.getElementById("allow_control").addEventListener("click", () => send("allow"));
    document.getElementById("deny_control").addEventListener("click", () => send("deny"));

    const frameTimer = setInterval(() => {
        if (!controller || !hasObservers || encoding ||
            socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount !== 0) return;
        const canvas = getCanvas();
        if (!canvas || !canvas.width || !canvas.height) return;
        const connection = socket;
        encoding = true;
        canvas.toBlob(image => {
            encoding = false;
            if (controller && socket === connection && connection.readyState === WebSocket.OPEN && image) {
                connection.send(image);
            }
        });
    }, 500);
    window.addEventListener("pagehide", () => {
        clearTimeout(reconnectTimer);
        clearInterval(frameTimer);
        const connection = socket;
        socket = null;
        connection?.close();
        showFrame(null);
    });
    window.addEventListener("pageshow", event => {
        if (event.persisted) location.reload();
    });
    connect();
}
