package com.pockettoytactics.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothServerSocket;
import android.bluetooth.BluetoothSocket;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * Offline link between two phones, exposed to the page as window.PTTNative.
 *
 * Transports (framework APIs only, no Google Play services, work in airplane mode once the radio is on):
 *   "bt"   Bluetooth Classic RFCOMM (insecure socket, no pairing needed on most phones).
 *   "wifi" TCP over a shared Wi-Fi network or one phone's hotspot, found through DNS-SD (NsdManager),
 *          or reached by typing the host's address.
 *
 * Events go back to the page through window.PTTNet.onNative(json):
 *   hosting, found, scanDone, connected, message, disconnected, error.
 */
@SuppressLint("MissingPermission")
public final class NetBridge implements Link.Listener {
    static final UUID BT_UUID = UUID.fromString("6f3a2c10-5b7e-4d0a-9a51-7c2e8b4d9f01");
    static final String NSD_TYPE = "_ptt._tcp.";
    static final int PORT = 47778;
    static final int REQ_PERMS = 41;
    static final int REQ_BT_ENABLE = 42;
    static final int REQ_DISCOVERABLE = 43;

    private final Activity activity;
    private final WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newCachedThreadPool();
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();
    private final Set<String> reported = Collections.synchronizedSet(new HashSet<>());

    private volatile Link link;
    private volatile Closeable server;
    private volatile boolean hosting;
    private Runnable pending;
    private BroadcastReceiver btReceiver;
    private NsdManager nsd;
    private NsdManager.RegistrationListener nsdRegistration;
    private NsdManager.DiscoveryListener nsdDiscovery;
    private final ArrayDeque<NsdServiceInfo> resolveQueue = new ArrayDeque<>();
    private boolean resolving;
    private WifiManager.MulticastLock multicastLock;
    private ScheduledFuture<?> scanTimeout;

    NetBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
        timer.scheduleAtFixedRate(this::tick, 2, 2, TimeUnit.SECONDS);
    }

    // ------------------------------------------------------------------ events to the page

    private void emit(String event, Object... kv) {
        JSONObject o = new JSONObject();
        try {
            o.put("e", event);
            for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]);
        } catch (Exception ignored) {
        }
        final String js = "window.PTTNet&&window.PTTNet.onNative(" + JSONObject.quote(o.toString()) + ")";
        main.post(() -> web.evaluateJavascript(js, null));
    }

    private void error(String text) {
        emit("error", "text", text);
    }

    // ------------------------------------------------------------------ page API

    @JavascriptInterface
    public String info() {
        JSONObject o = new JSONObject();
        try {
            o.put("deviceName", deviceName());
            BluetoothAdapter ad = adapter();
            o.put("bluetooth", ad == null ? "none" : (ad.isEnabled() ? "on" : "off"));
            o.put("ips", new JSONArray(localIps()));
            o.put("sdk", Build.VERSION.SDK_INT);
        } catch (Exception ignored) {
        }
        return o.toString();
    }

    @JavascriptInterface
    public void host(final String transport, final String name) {
        prepare(transport, () -> {
            stopAll();
            if ("bt".equals(transport)) startBluetoothHost();
            else startWifiHost();
        });
    }

    @JavascriptInterface
    public void scan(final String transport) {
        prepare(transport, () -> {
            stopScans();
            reported.clear();
            if ("bt".equals(transport)) startBluetoothScan();
            else startWifiScan();
        });
    }

    @JavascriptInterface
    public void stopScan() {
        io.execute(this::stopScans);
    }

    @JavascriptInterface
    public void connect(final String transport, final String address) {
        prepare(transport, () -> {
            stopScans();
            if ("bt".equals(transport)) connectBluetooth(address);
            else connectWifi(address);
        });
    }

    @JavascriptInterface
    public boolean send(String text) {
        Link l = link;
        if (l == null || !l.isOpen()) return false;
        l.send(text);
        return true;
    }

    @JavascriptInterface
    public void close() {
        io.execute(this::stopAll);
    }

    // ------------------------------------------------------------------ permissions and radios

    private String[] neededPermissions(String transport) {
        List<String> need = new ArrayList<>();
        if ("bt".equals(transport)) {
            if (Build.VERSION.SDK_INT >= 31) {
                need.add(Manifest.permission.BLUETOOTH_SCAN);
                need.add(Manifest.permission.BLUETOOTH_CONNECT);
                need.add(Manifest.permission.BLUETOOTH_ADVERTISE);
            } else {
                need.add(Manifest.permission.ACCESS_FINE_LOCATION);
            }
        }
        List<String> missing = new ArrayList<>();
        for (String p : need) {
            if (Build.VERSION.SDK_INT >= 23 && activity.checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) missing.add(p);
        }
        return missing.toArray(new String[0]);
    }

    /** Runs the action once permissions are granted and, for Bluetooth, the radio is on. */
    private void prepare(final String transport, final Runnable action) {
        main.post(() -> {
            String[] missing = neededPermissions(transport);
            if (missing.length > 0 && Build.VERSION.SDK_INT >= 23) {
                pending = () -> prepare(transport, action);
                activity.requestPermissions(missing, REQ_PERMS);
                return;
            }
            if ("bt".equals(transport)) {
                BluetoothAdapter ad = adapter();
                if (ad == null) {
                    error("Ce téléphone n'a pas de Bluetooth. Utilisez le Wi-Fi.");
                    return;
                }
                if (!ad.isEnabled()) {
                    pending = () -> io.execute(action);
                    try {
                        activity.startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), REQ_BT_ENABLE);
                    } catch (Exception e) {
                        error("Activez le Bluetooth dans les réglages du téléphone.");
                    }
                    return;
                }
            }
            io.execute(action);
        });
    }

    void onPermissionsResult(int requestCode, int[] grantResults) {
        if (requestCode != REQ_PERMS) return;
        boolean ok = grantResults.length > 0;
        for (int g : grantResults) ok &= g == PackageManager.PERMISSION_GRANTED;
        Runnable p = pending;
        pending = null;
        if (ok && p != null) p.run();
        else error("Autorisation refusée : le jeu hors ligne a besoin de l'accès aux appareils à proximité (Bluetooth).");
    }

    void onActivityResult(int requestCode, int resultCode) {
        if (requestCode == REQ_BT_ENABLE) {
            Runnable p = pending;
            pending = null;
            if (resultCode == Activity.RESULT_OK && p != null) p.run();
            else error("Le Bluetooth est désactivé.");
        }
    }

    private BluetoothAdapter adapter() {
        BluetoothManager bm = (BluetoothManager) activity.getSystemService(Context.BLUETOOTH_SERVICE);
        return bm != null ? bm.getAdapter() : null;
    }

    private String deviceName() {
        try {
            BluetoothAdapter ad = adapter();
            if (ad != null) {
                String n = ad.getName();
                if (n != null && !n.isEmpty()) return n;
            }
        } catch (SecurityException ignored) {
        }
        return Build.MODEL;
    }

    private static List<String> localIps() {
        List<String> ips = new ArrayList<>();
        try {
            Enumeration<NetworkInterface> it = NetworkInterface.getNetworkInterfaces();
            while (it != null && it.hasMoreElements()) {
                NetworkInterface ni = it.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> addrs = ni.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress()) ips.add(a.getHostAddress());
                }
            }
        } catch (Exception ignored) {
        }
        // Most likely LAN / hotspot address first.
        Collections.sort(ips, (a, b) -> Integer.compare(score(b), score(a)));
        return ips;
    }

    private static int score(String ip) {
        if (ip.startsWith("192.168.")) return 3;
        if (ip.startsWith("10.") || ip.startsWith("172.")) return 2;
        return 1;
    }

    // ------------------------------------------------------------------ links

    private void attach(String transport, String peer, java.io.InputStream in, java.io.OutputStream out, Closeable socket) {
        Link old = link;
        Link l = new Link(transport, peer, in, out, socket, this);
        link = l;
        if (old != null) old.close("remplacée");
        stopScans();
        l.start();
        emit("connected", "transport", transport, "peer", peer);
    }

    @Override
    public void onMessage(Link l, String text) {
        if (l == link) emit("message", "text", text);
    }

    @Override
    public void onClosed(Link l, String reason) {
        if (l == link) {
            link = null;
            emit("disconnected", "reason", reason);
        }
    }

    private void tick() {
        Link l = link;
        if (l == null) return;
        if (System.currentTimeMillis() - l.lastReceived > 9000) l.close("plus de réponse");
        else l.keepalive();
    }

    // ------------------------------------------------------------------ Bluetooth

    private void startBluetoothHost() {
        BluetoothAdapter ad = adapter();
        if (ad == null) return;
        main.post(() -> {
            try {
                Intent i = new Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE);
                i.putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 300);
                activity.startActivityForResult(i, REQ_DISCOVERABLE);
            } catch (Exception ignored) {
            }
        });
        final BluetoothServerSocket ss;
        try {
            ss = ad.listenUsingInsecureRfcommWithServiceRecord("PocketToyTactics", BT_UUID);
        } catch (IOException | SecurityException e) {
            error("Impossible d'ouvrir la partie Bluetooth.");
            return;
        }
        server = ss;
        hosting = true;
        emit("hosting", "transport", "bt", "name", deviceName());
        io.execute(() -> {
            while (hosting && server == ss) {
                try {
                    BluetoothSocket s = ss.accept();
                    String peer = s.getRemoteDevice() != null ? s.getRemoteDevice().getAddress() : "?";
                    attach("bt", peer, s.getInputStream(), s.getOutputStream(), s);
                } catch (IOException e) {
                    if (!(hosting && server == ss)) break;
                    sleep(400);
                }
            }
        });
    }

    private void startBluetoothScan() {
        final BluetoothAdapter ad = adapter();
        if (ad == null) return;
        try {
            for (BluetoothDevice d : ad.getBondedDevices()) report(d);
        } catch (SecurityException ignored) {
        }
        btReceiver = new BroadcastReceiver() {
            @Override
            @SuppressWarnings("deprecation")
            public void onReceive(Context context, Intent intent) {
                String action = intent.getAction();
                if (BluetoothDevice.ACTION_FOUND.equals(action)) {
                    BluetoothDevice d = intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE);
                    if (d != null) report(d);
                } else if (BluetoothAdapter.ACTION_DISCOVERY_FINISHED.equals(action)) {
                    emit("scanDone");
                }
            }
        };
        IntentFilter f = new IntentFilter();
        f.addAction(BluetoothDevice.ACTION_FOUND);
        f.addAction(BluetoothAdapter.ACTION_DISCOVERY_FINISHED);
        if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(btReceiver, f, Context.RECEIVER_EXPORTED);
        else activity.registerReceiver(btReceiver, f);
        try {
            ad.cancelDiscovery();
            if (!ad.startDiscovery()) error("Recherche Bluetooth impossible : vérifiez que la localisation est activée sur les anciens téléphones.");
        } catch (SecurityException e) {
            error("Autorisation Bluetooth manquante.");
        }
        scanTimeout = timer.schedule(() -> {
            stopScans();
            emit("scanDone");
        }, 25, TimeUnit.SECONDS);
    }

    private void report(BluetoothDevice d) {
        try {
            String addr = d.getAddress();
            if (addr == null || !reported.add(addr)) return;
            String name = d.getName();
            emit("found", "transport", "bt", "id", addr, "name", name != null ? name : addr);
        } catch (SecurityException ignored) {
        }
    }

    private void connectBluetooth(String address) {
        BluetoothAdapter ad = adapter();
        if (ad == null) return;
        BluetoothSocket s = null;
        try {
            ad.cancelDiscovery();
            BluetoothDevice d = ad.getRemoteDevice(address);
            s = d.createInsecureRfcommSocketToServiceRecord(BT_UUID);
            s.connect();
            attach("bt", address, s.getInputStream(), s.getOutputStream(), s);
        } catch (IOException | IllegalArgumentException | SecurityException e) {
            if (s != null) {
                try {
                    s.close();
                } catch (IOException ignored) {
                }
            }
            emit("disconnected", "reason", "pas de partie sur cet appareil");
        }
    }

    // ------------------------------------------------------------------ Wi-Fi / hotspot

    private NsdManager nsd() {
        if (nsd == null) nsd = (NsdManager) activity.getSystemService(Context.NSD_SERVICE);
        return nsd;
    }

    private void startWifiHost() {
        final ServerSocket ss;
        try {
            ss = new ServerSocket();
            ss.setReuseAddress(true);
            try {
                ss.bind(new InetSocketAddress(PORT));
            } catch (IOException busy) {
                ss.bind(new InetSocketAddress(0));
            }
        } catch (IOException e) {
            error("Impossible d'ouvrir la partie Wi-Fi.");
            return;
        }
        server = ss;
        hosting = true;
        final int port = ss.getLocalPort();
        try {
            NsdServiceInfo si = new NsdServiceInfo();
            si.setServiceName("PTT " + deviceName());
            si.setServiceType(NSD_TYPE);
            si.setPort(port);
            nsdRegistration = new NsdManager.RegistrationListener() {
                @Override public void onRegistrationFailed(NsdServiceInfo s, int code) { }
                @Override public void onUnregistrationFailed(NsdServiceInfo s, int code) { }
                @Override public void onServiceRegistered(NsdServiceInfo s) { }
                @Override public void onServiceUnregistered(NsdServiceInfo s) { }
            };
            nsd().registerService(si, NsdManager.PROTOCOL_DNS_SD, nsdRegistration);
        } catch (Exception ignored) {
            nsdRegistration = null; // manual address still works
        }
        List<String> ips = localIps();
        String addr = ips.isEmpty() ? "?" : ips.get(0) + (port == PORT ? "" : ":" + port);
        emit("hosting", "transport", "wifi", "name", deviceName(), "addr", addr);
        io.execute(() -> {
            while (hosting && server == ss) {
                try {
                    Socket s = ss.accept();
                    s.setTcpNoDelay(true);
                    attach("wifi", s.getInetAddress().getHostAddress(), s.getInputStream(), s.getOutputStream(), s);
                } catch (IOException e) {
                    if (!(hosting && server == ss)) break;
                    sleep(300);
                }
            }
        });
    }

    private void startWifiScan() {
        try {
            WifiManager wm = (WifiManager) activity.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                multicastLock = wm.createMulticastLock("ptt-discovery");
                multicastLock.setReferenceCounted(false);
                multicastLock.acquire();
            }
        } catch (Exception ignored) {
        }
        nsdDiscovery = new NsdManager.DiscoveryListener() {
            @Override public void onStartDiscoveryFailed(String type, int code) { error("Recherche Wi-Fi impossible : tapez l'adresse de l'hôte."); }
            @Override public void onStopDiscoveryFailed(String type, int code) { }
            @Override public void onDiscoveryStarted(String type) { }
            @Override public void onDiscoveryStopped(String type) { }
            @Override public void onServiceLost(NsdServiceInfo s) { }
            @Override
            public void onServiceFound(NsdServiceInfo s) {
                synchronized (resolveQueue) {
                    resolveQueue.add(s);
                }
                resolveNext();
            }
        };
        try {
            nsd().discoverServices(NSD_TYPE, NsdManager.PROTOCOL_DNS_SD, nsdDiscovery);
        } catch (Exception e) {
            nsdDiscovery = null;
            error("Recherche Wi-Fi impossible : tapez l'adresse de l'hôte.");
        }
        scanTimeout = timer.schedule(() -> {
            stopScans();
            emit("scanDone");
        }, 12, TimeUnit.SECONDS);
    }

    @SuppressWarnings("deprecation")
    private void resolveNext() {
        final NsdServiceInfo next;
        synchronized (resolveQueue) {
            if (resolving || resolveQueue.isEmpty()) return;
            resolving = true;
            next = resolveQueue.poll();
        }
        try {
            nsd().resolveService(next, new NsdManager.ResolveListener() {
                @Override
                public void onResolveFailed(NsdServiceInfo s, int code) {
                    done();
                }

                @Override
                public void onServiceResolved(NsdServiceInfo s) {
                    InetAddress h = s.getHost();
                    if (h != null) {
                        String id = h.getHostAddress() + ":" + s.getPort();
                        if (reported.add(id)) {
                            String name = s.getServiceName();
                            if (name != null && name.startsWith("PTT ")) name = name.substring(4);
                            emit("found", "transport", "wifi", "id", id, "name", name);
                        }
                    }
                    done();
                }

                private void done() {
                    synchronized (resolveQueue) {
                        resolving = false;
                    }
                    resolveNext();
                }
            });
        } catch (Exception e) {
            synchronized (resolveQueue) {
                resolving = false;
            }
        }
    }

    private void connectWifi(String address) {
        String hostPart = address;
        int port = PORT;
        int colon = address.lastIndexOf(':');
        if (colon > 0) {
            hostPart = address.substring(0, colon);
            try {
                port = Integer.parseInt(address.substring(colon + 1));
            } catch (NumberFormatException ignored) {
            }
        }
        Socket s = new Socket();
        try {
            s.setTcpNoDelay(true);
            s.connect(new InetSocketAddress(hostPart, port), 4000);
            attach("wifi", hostPart, s.getInputStream(), s.getOutputStream(), s);
        } catch (IOException e) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
            emit("disconnected", "reason", "hôte injoignable à " + address);
        }
    }

    // ------------------------------------------------------------------ teardown

    private void stopScans() {
        if (scanTimeout != null) {
            scanTimeout.cancel(false);
            scanTimeout = null;
        }
        if (btReceiver != null) {
            try {
                activity.unregisterReceiver(btReceiver);
            } catch (Exception ignored) {
            }
            btReceiver = null;
            try {
                BluetoothAdapter ad = adapter();
                if (ad != null) ad.cancelDiscovery();
            } catch (SecurityException ignored) {
            }
        }
        if (nsdDiscovery != null) {
            try {
                nsd().stopServiceDiscovery(nsdDiscovery);
            } catch (Exception ignored) {
            }
            nsdDiscovery = null;
        }
        if (multicastLock != null) {
            try {
                multicastLock.release();
            } catch (Exception ignored) {
            }
            multicastLock = null;
        }
        synchronized (resolveQueue) {
            resolveQueue.clear();
        }
    }

    private void stopAll() {
        stopScans();
        hosting = false;
        Closeable s = server;
        server = null;
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
            }
        }
        if (nsdRegistration != null) {
            try {
                nsd().unregisterService(nsdRegistration);
            } catch (Exception ignored) {
            }
            nsdRegistration = null;
        }
        Link l = link;
        link = null;
        if (l != null) l.close("arrêtée");
    }

    void shutdown() {
        stopAll();
        timer.shutdownNow();
        io.shutdownNow();
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }
}
