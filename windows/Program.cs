using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
internal static class Program {
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count,Input[] inputs,int size);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code,uint mapType);

    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint Type; public InputData Data; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public MouseInput Mouse;
        [FieldOffset(0)] public KeyboardInput Keyboard;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct MouseInput {
        public int X,Y; public uint Data,Flags,Time; public UIntPtr Extra;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct KeyboardInput {
        public ushort VirtualKey,Scan; public uint Flags,Time; public UIntPtr Extra;
    }
    static bool Submit(Input input) => SendInput(1,new[]{input},Marshal.SizeOf<Input>())==1;
    static bool SendMouse(uint flags,uint data=0,int x=0,int y=0) => Submit(new Input {
        Type=0,Data=new InputData { Mouse=new MouseInput { Flags=flags,Data=data,X=x,Y=y } }
    });
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool GetClipCursor(out Rect rect);
    [DllImport("user32.dll")] static extern bool GetCursorInfo(ref CursorInfo info);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct CursorInfo { public uint Size,Flags; public IntPtr Handle; public int X,Y; }
    static System.Drawing.Rectangle selectedBounds;
    // A best-effort game mouse hint, never a command to clip the Windows cursor.
    // Only send a boolean, not foreground application names or coordinates.
    static bool GameMouseLocked() {
        var foreground=GetForegroundWindow();
        if(foreground==IntPtr.Zero||Screen.FromHandle(foreground).Bounds!=selectedBounds)return false;
        var info=new CursorInfo { Size=(uint)Marshal.SizeOf<CursorInfo>() };
        if(!GetCursorInfo(ref info)||!selectedBounds.Contains(info.X,info.Y))return false;
        if(!GetClipCursor(out var clip))return false;
        var rectangle=System.Drawing.Rectangle.FromLTRB(clip.Left,clip.Top,clip.Right,clip.Bottom);
        bool confined=rectangle.Width>0&&rectangle.Height>0&&rectangle!=SystemInformation.VirtualScreen&&selectedBounds.Contains(rectangle);
        // CURSOR_SUPPRESSED (touch/pen) is not evidence of mouse-look.
        bool hidden=info.Flags==0;
        return confined||hidden;
    }
    static void WatchMouseLock() {
        bool? candidate=null;
        while(true) {
            bool locked=false;
            try { locked=GameMouseLocked(); } catch { }
            // Two matching samples prevent flicker as games transition into menus.
            if(candidate==locked) {
                try { Console.WriteLine(locked?"mouse-lock:1":"mouse-lock:0"); } catch { return; }
            }
            candidate=locked;
            Thread.Sleep(150);
        }
    }
    static readonly HashSet<byte> held=new();
    static readonly HashSet<int> buttons=new();
    static readonly uint[] downFlags={2,32,8},upFlags={4,64,16};
    static byte Key(string code) {
        if(code.Length==4&&code.StartsWith("Key")&&code[3]>='A'&&code[3]<='Z')return (byte)code[3];
        if(code.Length==6&&code.StartsWith("Digit")&&char.IsAsciiDigit(code[5]))return (byte)code[5];
        if(code.StartsWith("F")&&int.TryParse(code[1..],out int f)&&f>=1&&f<=12)return (byte)(111+f);
        return code switch {
          "ShiftLeft"=>160,"ShiftRight"=>161,"ControlLeft"=>162,"ControlRight"=>163,"AltLeft"=>164,"AltRight"=>165,
          "Escape"=>27,"MetaLeft"=>91,"MetaRight"=>92,
          "Enter"=>13,"Backspace"=>8,"Tab"=>9,"Space"=>32,"Delete"=>46,"Insert"=>45,"Home"=>36,"End"=>35,"PageUp"=>33,"PageDown"=>34,
          "ArrowLeft"=>37,"ArrowUp"=>38,"ArrowRight"=>39,"ArrowDown"=>40,
          "Minus"=>189,"Equal"=>187,"BracketLeft"=>219,"BracketRight"=>221,"Backslash"=>220,
          "Semicolon"=>186,"Quote"=>222,"Comma"=>188,"Period"=>190,"Slash"=>191,"Backquote"=>192,_=>0
        };
    }
    static bool SendKey(byte key,bool down) {
        // Standard Windows keyboard input, with a physical scan code for ordinary keys.
        // Windows may reject synthetic input (e.g. a higher-integrity or protected app).
        uint scan=MapVirtualKey(key,4);
        uint flags=down?0u:2u;
        ushort vk=key,physical=0;
        if((scan&0xff)!=0&&(scan>>8==0||scan>>8==0xe0)) {
            vk=0;physical=(ushort)(scan&0xff);flags|=8;
            if(scan>>8==0xe0)flags|=1;
        }
        return Submit(new Input { Type=1,Data=new InputData {
            Keyboard=new KeyboardInput { VirtualKey=vk,Scan=physical,Flags=flags }
        }});
    }
    static void Release() {
        foreach(byte key in held)SendKey(key,false);
        held.Clear();foreach(int b in buttons)SendMouse(upFlags[b]);buttons.Clear();
    }
    static bool Move(JsonElement e) {
        double x=e.GetProperty("x").GetDouble(),y=e.GetProperty("y").GetDouble();
        if(!double.IsFinite(x)||!double.IsFinite(y)||x<0||x>1||y<0||y>1)return false;
        var bounds=selectedBounds;
        var desktop=SystemInformation.VirtualScreen;
        if(desktop.Width<=0||desktop.Height<=0||!desktop.Contains(bounds))return false;
        int px=bounds.X+(int)Math.Round(x*(bounds.Width-1));
        int py=bounds.Y+(int)Math.Round(y*(bounds.Height-1));
        // Absolute mouse movement is normalized over the full virtual desktop,
        // but the target itself remains bounded to the locally approved monitor.
        int nx=(int)Math.Clamp(Math.Floor((px-desktop.Left+0.5)*65536.0/desktop.Width),0,65535);
        int ny=(int)Math.Clamp(Math.Floor((py-desktop.Top+0.5)*65536.0/desktop.Height),0,65535);
        return SendMouse(0xC001,0,nx,ny);
    }
    static bool CursorOnApprovedDisplay() => Screen.AllScreens.Any(s=>s.Bounds==selectedBounds)&&selectedBounds.Contains(Cursor.Position);
    static void Relative(JsonElement e) {
        int dx=e.GetProperty("dx").GetInt32(),dy=e.GetProperty("dy").GetInt32();
        if(dx < -8192 || dx > 8192 || dy < -8192 || dy > 8192 || !CursorOnApprovedDisplay())return;
        var pos=Cursor.Position;
        // Relative motion for mouse-look; never deliberately target another monitor.
        dx=Math.Clamp(dx,selectedBounds.Left-pos.X,selectedBounds.Right-1-pos.X);
        dy=Math.Clamp(dy,selectedBounds.Top-pos.Y,selectedBounds.Bottom-1-pos.Y);
        if(dx!=0||dy!=0)SendMouse(1,0,dx,dy);
    }
    static void Handle(JsonElement e) {
        switch(e.GetProperty("type").GetString()) {
            case "move": Move(e);break;
            case "relative": Relative(e);break;
            case "relative-button":
                int rb=e.GetProperty("button").GetInt32();bool rd=e.GetProperty("down").GetBoolean();
                if(rb<0||rb>2)break;
                if(rd) {
                    if(CursorOnApprovedDisplay()&&!buttons.Contains(rb)&&SendMouse(downFlags[rb]))buttons.Add(rb);
                } else if(buttons.Contains(rb)&&SendMouse(upFlags[rb]))buttons.Remove(rb);
                break;
            case "button":
                int b=e.GetProperty("button").GetInt32();bool down=e.GetProperty("down").GetBoolean();
                if(b<0||b>2)break;
                bool moved=Move(e);
                if(down) {
                    if(moved&&!buttons.Contains(b)&&SendMouse(downFlags[b]))buttons.Add(b);
                } else if(buttons.Contains(b)&&SendMouse(upFlags[b]))buttons.Remove(b);
                break;
            case "wheel":
                int d=e.GetProperty("delta").GetInt32();
                if(d==1||d==-1)SendMouse(0x800,unchecked((uint)(-120*d)));
                break;
            case "key":
                byte k=Key(e.GetProperty("code").GetString()??"");bool press=e.GetProperty("down").GetBoolean();
                if(k!=0) {
                    if(press&&!held.Contains(k)&&SendKey(k,true))held.Add(k);
                    else if(!press&&held.Contains(k)&&SendKey(k,false))held.Remove(k);
                }
                break;
            case "release": Release();break;
        }
    }
    [STAThread] static void Main(string[] args) {
        if(args.Length>0&&args[0]=="--cleanup-installer") {InstallerCleanup.Run(args);return;}
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        if(args.Length!=4||!int.TryParse(args[0],out int x)||!int.TryParse(args[1],out int y)||!int.TryParse(args[2],out int w)||!int.TryParse(args[3],out int h)||w<=0||h<=0)return;
        selectedBounds=new System.Drawing.Rectangle(x,y,w,h);
        if(!Screen.AllScreens.Any(s=>s.Bounds==selectedBounds))return;
        var watcher=new Thread(WatchMouseLock) { IsBackground=true };watcher.Start();
        try {
            string? line;
            while((line=Console.ReadLine())!=null) {
                if(line.Length>512)break;
                try {using var doc=JsonDocument.Parse(line);Handle(doc.RootElement);}
                catch {break;}
            }
        } finally {Release();}
    }
}

