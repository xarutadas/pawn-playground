#if defined _open_mp_included
	#endinput
#endif
#define _open_mp_included

#include <a_samp>

#define TEXT_DRAW_FONT_0 (0)
#define TEXT_DRAW_FONT_1 (1)
#define TEXT_DRAW_FONT_2 (2)
#define TEXT_DRAW_FONT_3 (3)
#define TEXT_DRAW_FONT_SPRITE_DRAW (4)
#define TEXT_DRAW_FONT_MODEL_PREVIEW (5)
#define TEXT_DRAW_ALIGN_LEFT (1)
#define TEXT_DRAW_ALIGN_CENTER (2)
#define TEXT_DRAW_ALIGN_CENTRE (2)
#define TEXT_DRAW_ALIGN_RIGHT (3)

native TextDrawColour(Text:text, colour);
native TextDrawBoxColour(Text:text, colour);
native TextDrawBackgroundColour(Text:text, colour);
native TextDrawSetPreviewVehicleColours(Text:text, colour1, colour2) = TextDrawSetPreviewVehCol;
native TextDrawIsVisibleForPlayer(playerid, Text:text);
native PlayerTextDrawColour(playerid, PlayerText:text, colour);
native PlayerTextDrawBoxColour(playerid, PlayerText:text, colour);
native PlayerTextDrawBackgroundColour(playerid, PlayerText:text, colour);
native PlayerTextDrawSetPreviewVehicleColours(playerid, PlayerText:text, colour1, colour2) = PlayerTextDrawSetPreviewVehCol;
native PlayerTextDrawIsVisible(playerid, PlayerText:text);
