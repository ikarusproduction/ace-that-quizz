package com.pockettoytactics.app;

import java.io.Closeable;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * One reliable two-way stream between the phones (a Bluetooth RFCOMM socket or a TCP socket).
 * Messages are UTF-8 strings framed by a 4-byte big-endian length; a zero-length frame is a keepalive.
 * Same framing as the C# core (Runtime/Net/Transport.cs).
 */
final class Link {
    interface Listener {
        void onMessage(Link link, String text);
        void onClosed(Link link, String reason);
    }

    static final int MAX_FRAME = 1 << 22;

    final String transport;
    final String peer;
    private final DataInputStream in;
    private final DataOutputStream out;
    private final Closeable socket;
    private final Listener listener;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private volatile boolean open = true;
    volatile long lastReceived = System.currentTimeMillis();

    Link(String transport, String peer, InputStream in, OutputStream out, Closeable socket, Listener listener) {
        this.transport = transport;
        this.peer = peer;
        this.in = new DataInputStream(in);
        this.out = new DataOutputStream(out);
        this.socket = socket;
        this.listener = listener;
    }

    void start() {
        Thread t = new Thread(this::readLoop, "ptt-link-read");
        t.setDaemon(true);
        t.start();
    }

    private void readLoop() {
        String reason = "fermée";
        try {
            while (open) {
                int n = in.readInt();
                lastReceived = System.currentTimeMillis();
                if (n == 0) continue;
                if (n < 0 || n > MAX_FRAME) throw new IOException("trame invalide");
                byte[] buf = new byte[n];
                in.readFully(buf);
                listener.onMessage(this, new String(buf, StandardCharsets.UTF_8));
            }
        } catch (IOException e) {
            reason = e.getMessage() != null ? e.getMessage() : "perdue";
        }
        close(reason);
    }

    void send(String text) {
        final byte[] data = text.getBytes(StandardCharsets.UTF_8);
        writeFrame(data);
    }

    void keepalive() {
        writeFrame(new byte[0]);
    }

    private void writeFrame(final byte[] data) {
        if (!open) return;
        try {
            writer.execute(() -> {
                try {
                    out.writeInt(data.length);
                    if (data.length > 0) out.write(data);
                    out.flush();
                } catch (IOException e) {
                    close("écriture impossible");
                }
            });
        } catch (Exception ignored) {
            // writer already shut down
        }
    }

    boolean isOpen() {
        return open;
    }

    void close(String reason) {
        boolean wasOpen;
        synchronized (this) {
            wasOpen = open;
            open = false;
        }
        if (!wasOpen) return;
        try {
            socket.close();
        } catch (IOException ignored) {
        }
        writer.shutdownNow();
        listener.onClosed(this, reason);
    }
}
