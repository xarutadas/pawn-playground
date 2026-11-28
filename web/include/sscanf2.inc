#if defined _sscanf_included
	#endinput
#endif
#define _sscanf_included

native sscanf(const data[], const format[], {Float, _}:...);
native unformat(const data[], const format[], {Float, _}:...) = sscanf;
