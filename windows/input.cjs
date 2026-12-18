// Validate and bound untrusted input before it reaches the local helper.
const keys=/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Escape|Meta(Left|Right)|Enter|Backspace|Tab|Space|Delete|Home|End|PageUp|PageDown|Insert|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Comma|Period|Slash|Backquote)$/;
function validate(d){
  if(!d||typeof d!=='object')return null;
  const point=()=>Number.isFinite(d.x)&&Number.isFinite(d.y)&&d.x>=0&&d.x<=1&&d.y>=0&&d.y<=1;
  if(d.type==='release')return {type:'release'};
  if(d.type==='move'&&point())return {type:'move',x:d.x,y:d.y};
  if(d.type==='button'&&point()&&[0,1,2].includes(d.button)&&typeof d.down==='boolean')return {type:'button',x:d.x,y:d.y,button:d.button,down:d.down};
  if(d.type==='relative'&&Number.isInteger(d.dx)&&Number.isInteger(d.dy)&&Math.abs(d.dx)<=8192&&Math.abs(d.dy)<=8192)return {type:'relative',dx:d.dx,dy:d.dy};
  if(d.type==='relative-button'&&[0,1,2].includes(d.button)&&typeof d.down==='boolean')return {type:'relative-button',button:d.button,down:d.down};
  if(d.type==='wheel'&&[-1,1].includes(d.delta))return {type:'wheel',delta:d.delta};
  if(d.type==='key'&&typeof d.code==='string'&&keys.test(d.code)&&typeof d.down==='boolean')return {type:'key',code:d.code,down:d.down};
  return null;
}
module.exports={validate};
