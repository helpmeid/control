using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Forms;
internal static class Program {
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x,int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags,uint x,uint y,uint data,UIntPtr extra);
    [DllImport("user32.dll")] static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    static System.Drawing.Rectangle selectedBounds;
    static readonly HashSet<byte> held=new();
    static readonly HashSet<int> buttons=new();
    static readonly uint[] downFlags={2,32,8},upFlags={4,64,16};
    static byte Key(string code) {
        if(code.Length==4&&code.StartsWith("Key")&&code[3]>='A'&&code[3]<='Z')return (byte)code[3];
        if(code.Length==6&&code.StartsWith("Digit")&&char.IsAsciiDigit(code[5]))return (byte)code[5];
        if(code.StartsWith("F")&&int.TryParse(code[1..],out int f)&&f>=1&&f<=12)return (byte)(111+f);
        return code switch {
          "ShiftLeft"=>160,"ShiftRight"=>161,"ControlLeft"=>162,"ControlRight"=>163,"AltLeft"=>164,"AltRight"=>165,
          "Enter"=>13,"Backspace"=>8,"Tab"=>9,"Space"=>32,"Delete"=>46,"Insert"=>45,"Home"=>36,"End"=>35,"PageUp"=>33,"PageDown"=>34,
          "ArrowLeft"=>37,"ArrowUp"=>38,"ArrowRight"=>39,"ArrowDown"=>40,
          "Minus"=>189,"Equal"=>187,"BracketLeft"=>219,"BracketRight"=>221,"Backslash"=>220,
          "Semicolon"=>186,"Quote"=>222,"Comma"=>188,"Period"=>190,"Slash"=>191,"Backquote"=>192,_=>0
        };
    }
    static void SendKey(byte key,bool down) {
        uint flags=(down?0u:2u)|((key>=33&&key<=46||key==163||key==165)?1u:0u);
        keybd_event(key,0,flags,UIntPtr.Zero);
    }
    static void Release() {
        foreach(byte key in held)SendKey(key,false);
        held.Clear();foreach(int b in buttons)mouse_event(upFlags[b],0,0,0,UIntPtr.Zero);buttons.Clear();
    }
    static bool Move(JsonElement e) {
        double x=e.GetProperty("x").GetDouble(),y=e.GetProperty("y").GetDouble();
        if(!double.IsFinite(x)||!double.IsFinite(y)||x<0||x>1||y<0||y>1)return false;
        var bounds=selectedBounds;
        return SetCursorPos(bounds.X+(int)Math.Round(x*(bounds.Width-1)),bounds.Y+(int)Math.Round(y*(bounds.Height-1)));
    }
    static void Handle(JsonElement e) {
        switch(e.GetProperty("type").GetString()) {
            case "move": Move(e);break;
            case "button":
                int b=e.GetProperty("button").GetInt32();bool down=e.GetProperty("down").GetBoolean();
                if(b<0||b>2||!Move(e))break;
                if(down?buttons.Add(b):buttons.Remove(b)) mouse_event(down?downFlags[b]:upFlags[b],0,0,0,UIntPtr.Zero);
                break;
            case "wheel":
                int d=e.GetProperty("delta").GetInt32();
                if(d==1||d==-1)mouse_event(0x800,0,0,unchecked((uint)(-120*d)),UIntPtr.Zero);
                break;
            case "key":
                byte k=Key(e.GetProperty("code").GetString()??"");bool press=e.GetProperty("down").GetBoolean();
                if(k!=0&&(press?held.Add(k):held.Remove(k)))SendKey(k,press);break;
            case "release": Release();break;
        }
    }
    [STAThread] static void Main(string[] args) {
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        if(args.Length!=4||!int.TryParse(args[0],out int x)||!int.TryParse(args[1],out int y)||!int.TryParse(args[2],out int w)||!int.TryParse(args[3],out int h)||w<=0||h<=0)return;
        selectedBounds=new System.Drawing.Rectangle(x,y,w,h);
        if(!Screen.AllScreens.Any(s=>s.Bounds==selectedBounds))return;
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
