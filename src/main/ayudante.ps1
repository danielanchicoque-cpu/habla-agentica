# Ayudante de Habla Agéntica: un proceso persistente que responde peticiones
# JSON (una por línea) por stdin/stdout.
#   {"id":1,"cmd":"proceso"}   -> nombre del proceso de la ventana activa
#   {"id":2,"cmd":"silenciar","excluir":"HablaAgentica"} -> silencia las demás apps; devuelve los PID silenciados
#   {"id":3,"cmd":"restaurar","pids":[123]} -> quita el silencio a esos PID (y a los que recuerde)
#   {"id":4,"cmd":"teclas","codigos":[54,3613]} -> cuáles de esas teclas están presionadas
#   {"id":5,"cmd":"texto"}     -> texto del campo con el foco (null si no se puede leer)
#   {"id":6,"cmd":"editable"}  -> 'si' | 'no' | 'desconocido': ¿hay un campo de texto con el foco?
#   {"id":7,"cmd":"ventana"}   -> identificador (HWND) de la ventana activa, como texto
#   {"id":8,"cmd":"activar","ventana":"1234"} -> vuelve a poner esa ventana al frente; true si quedó activa
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class HablaTeclado {
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
    // Recibe códigos de uiohook (scan codes; 0x0Exx = tecla extendida) y
    // devuelve los que están físicamente presionados.
    public static int[] Abajo(int[] codigos) {
        var res = new System.Collections.Generic.List<int>();
        foreach (var c in codigos) {
            uint sc = (uint)(c & 0xFF);
            if ((c & 0xFF00) == 0x0E00) sc |= 0xE000;
            uint vk = MapVirtualKey(sc, 3); // MAPVK_VSC_TO_VK_EX
            if (c == 3675) vk = 0x5B; // Win izq
            if (c == 3676) vk = 0x5C; // Win der
            if (vk != 0 && (GetAsyncKeyState((int)vk) & 0x8000) != 0) res.Add(c);
        }
        return res.ToArray();
    }
}

public static class HablaVentana {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool unir);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    public static uint PidActivo() {
        uint pid;
        GetWindowThreadProcessId(GetForegroundWindow(), out pid);
        return pid;
    }
    public static long Activa() { return GetForegroundWindow().ToInt64(); }
    // Vuelve a poner al frente la ventana donde empezó el dictado, para que
    // el texto no caiga en otra si el usuario cambió de ventana mientras se
    // procesaba. Windows solo deja traer una ventana al frente al proceso que
    // tiene el foco, así que se une un momento a la cola de entrada de la
    // ventana activa. Idea tomada de OpenWhispr (MIT).
    public static bool Activar(long id) {
        IntPtr h = new IntPtr(id);
        if (h == IntPtr.Zero || !IsWindow(h)) return false;
        IntPtr actual = GetForegroundWindow();
        if (actual == h) return true;
        if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE
        uint pid;
        uint hiloActual = GetWindowThreadProcessId(actual, out pid);
        uint propio = GetCurrentThreadId();
        bool unido = hiloActual != 0 && hiloActual != propio && AttachThreadInput(propio, hiloActual, true);
        try {
            BringWindowToTop(h);
            SetForegroundWindow(h);
        } finally {
            if (unido) AttachThreadInput(propio, hiloActual, false);
        }
        return GetForegroundWindow() == h;
    }
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumeratorCom {}

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IMMDeviceCollection devices);
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection {
    [PreserveSig] int GetCount(out uint count);
    [PreserveSig] int Item(uint index, out IMMDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
    [PreserveSig] int GetAudioSessionControl(IntPtr a, int b, out IntPtr c);
    [PreserveSig] int GetSimpleAudioVolume(IntPtr a, int b, out IntPtr c);
    [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator sesiones);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
    [PreserveSig] int GetCount(out int count);
    [PreserveSig] int GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object sesion);
}

[ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
    [PreserveSig] int GetState(out int s);
    [PreserveSig] int GetDisplayName(out IntPtr s);
    [PreserveSig] int SetDisplayName(IntPtr s, ref Guid g);
    [PreserveSig] int GetIconPath(out IntPtr s);
    [PreserveSig] int SetIconPath(IntPtr s, ref Guid g);
    [PreserveSig] int GetGroupingParam(out Guid g);
    [PreserveSig] int SetGroupingParam(ref Guid g, ref Guid c);
    [PreserveSig] int RegisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int UnregisterAudioSessionNotification(IntPtr n);
    [PreserveSig] int GetSessionIdentifier(out IntPtr s);
    [PreserveSig] int GetSessionInstanceIdentifier(out IntPtr s);
    [PreserveSig] int GetProcessId(out uint pid);
}

[ComImport, Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
    [PreserveSig] int SetMasterVolume(float v, ref Guid g);
    [PreserveSig] int GetMasterVolume(out float v);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid g);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
}

// Silencia el audio de cada app por separado (como el mezclador de volumen
// de Windows), menos el de Habla Agéntica: así sus tonos siempre se oyen.
public static class HablaAudio {
    static string NombreProceso(uint pid) {
        try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
    }

    // Recorre las sesiones de audio de todas las salidas activas.
    static void PorCadaSesion(Action<uint, ISimpleAudioVolume> fn) {
        var enumerador = (IMMDeviceEnumerator)(new MMDeviceEnumeratorCom());
        IMMDeviceCollection salidas;
        Marshal.ThrowExceptionForHR(enumerador.EnumAudioEndpoints(0, 1, out salidas)); // eRender, ACTIVE
        uint n;
        salidas.GetCount(out n);
        for (uint d = 0; d < n; d++) {
            try {
                IMMDevice salida;
                if (salidas.Item(d, out salida) != 0) continue;
                Guid iid = typeof(IAudioSessionManager2).GUID;
                object o;
                if (salida.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) continue;
                IAudioSessionEnumerator sesiones;
                if (((IAudioSessionManager2)o).GetSessionEnumerator(out sesiones) != 0) continue;
                int c;
                sesiones.GetCount(out c);
                for (int i = 0; i < c; i++) {
                    try {
                        object s;
                        if (sesiones.GetSession(i, out s) != 0) continue;
                        uint pid;
                        ((IAudioSessionControl2)s).GetProcessId(out pid);
                        fn(pid, (ISimpleAudioVolume)s);
                    } catch { }
                }
            } catch { }
        }
    }

    // Silencia las sesiones que suenan ahora, excepto las del proceso
    // `excluir`. Devuelve los PID que silenció (los que ya estaban
    // silenciados se dejan quietos para no "desilenciarlos" después).
    public static uint[] Silenciar(string excluir) {
        var silenciados = new System.Collections.Generic.HashSet<uint>();
        Guid ctx = Guid.Empty;
        PorCadaSesion((pid, vol) => {
            if (!String.IsNullOrEmpty(excluir) && String.Equals(NombreProceso(pid), excluir, StringComparison.OrdinalIgnoreCase)) return;
            bool m;
            if (vol.GetMute(out m) != 0 || m) return;
            if (vol.SetMute(true, ref ctx) == 0) silenciados.Add(pid);
        });
        var r = new uint[silenciados.Count];
        silenciados.CopyTo(r);
        return r;
    }

    public static void Restaurar(uint[] pids) {
        var lista = new System.Collections.Generic.HashSet<uint>(pids);
        Guid ctx = Guid.Empty;
        PorCadaSesion((pid, vol) => { if (lista.Contains(pid)) vol.SetMute(false, ref ctx); });
    }
}
'@

# PID silenciados por este ayudante, por si main no alcanzó a recibirlos.
$silenciados = New-Object 'System.Collections.Generic.HashSet[uint32]'
$uiaCargado = $false
$MAX_TEXTO = 20000

# Texto del campo que tiene el foco, leído por UI Automation (para que la app
# vea qué corrigió el usuario y aprenda). Devuelve $null si el campo no lo
# deja leer o es de contraseña.
function Cargar-Uia {
    if (-not $script:uiaCargado) {
        Add-Type -AssemblyName UIAutomationClient
        Add-Type -AssemblyName UIAutomationTypes
        $script:uiaCargado = $true
    }
}

# ¿Lo que tiene el foco es un campo donde se puede escribir? Solo responde
# 'no' cuando está claro (escritorio, una lista, un botón…); ante la duda
# responde 'si' o 'desconocido' y la app pega como siempre.
function Revisar-Editable {
    Cargar-Uia
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $el) { return 'no' }
    $tipo = $el.Current.ControlType
    $tipos = [System.Windows.Automation.ControlType]
    if ($tipo -eq $tipos::Edit -or $tipo -eq $tipos::Document) { return 'si' }
    $patron = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$patron)) { return 'si' }
    if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$patron) -and -not $patron.Current.IsReadOnly) { return 'si' }
    $noTexto = @($tipos::List, $tipos::ListItem, $tipos::Button, $tipos::Tree, $tipos::TreeItem, $tipos::MenuItem,
        $tipos::Menu, $tipos::MenuBar, $tipos::Image, $tipos::Tab, $tipos::TabItem, $tipos::Hyperlink, $tipos::CheckBox,
        $tipos::RadioButton, $tipos::ToolBar, $tipos::StatusBar, $tipos::TitleBar, $tipos::DataItem)
    if ($noTexto -contains $tipo) { return 'no' }
    # Escritorio y barra de tareas.
    if (@('Progman', 'WorkerW', 'SHELLDLL_DefView', 'SysListView32', 'Shell_TrayWnd') -contains $el.Current.ClassName) { return 'no' }
    return 'desconocido'
}

function Leer-TextoEnfocado {
    Cargar-Uia
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    if ($null -eq $el -or $el.Current.IsPassword) { return $null }
    $texto = $null
    $tp = $null
    if ($el.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$tp)) {
        $texto = $tp.DocumentRange.GetText($MAX_TEXTO)
    } else {
        $vp = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$vp)) { $texto = $vp.Current.Value }
    }
    if ($texto -and $texto.Length -gt $MAX_TEXTO) { $texto = $texto.Substring(0, $MAX_TEXTO) }
    return $texto
}

while ($true) {
    $linea = [Console]::In.ReadLine()
    if ($null -eq $linea) { break }
    if ($linea.Trim() -eq '') { continue }
    $id = $null
    try {
        $peticion = $linea | ConvertFrom-Json
        $id = $peticion.id
        $valor = $null
        switch ($peticion.cmd) {
            'proceso' {
                $proceso = Get-Process -Id ([HablaVentana]::PidActivo()) -ErrorAction SilentlyContinue
                $valor = if ($proceso) { $proceso.ProcessName } else { '' }
            }
            'teclas' {
                $valor = @([HablaTeclado]::Abajo([int[]]@($peticion.codigos)))
            }
            'silenciar' {
                $pids = [HablaAudio]::Silenciar([string]$peticion.excluir)
                foreach ($p in $pids) { [void]$silenciados.Add($p) }
                $valor = @($pids)
            }
            'restaurar' {
                foreach ($p in @($peticion.pids)) { if ($null -ne $p) { [void]$silenciados.Add([uint32]$p) } }
                $todos = New-Object 'uint32[]' $silenciados.Count
                $silenciados.CopyTo($todos)
                $silenciados.Clear()
                if ($todos.Length -gt 0) { [HablaAudio]::Restaurar($todos) }
            }
            'texto' {
                $valor = Leer-TextoEnfocado
            }
            'editable' {
                $valor = Revisar-Editable
            }
            'ventana' {
                $valor = [string][HablaVentana]::Activa()
            }
            'activar' {
                $valor = [HablaVentana]::Activar([long]$peticion.ventana)
            }
            default { throw "Comando desconocido: $($peticion.cmd)" }
        }
        $respuesta = @{ id = $id; ok = $true; valor = $valor }
    } catch {
        $respuesta = @{ id = $id; ok = $false; valor = $_.Exception.Message }
    }
    [Console]::Out.WriteLine(($respuesta | ConvertTo-Json -Compress))
    [Console]::Out.Flush()
}
