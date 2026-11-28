#if defined _izcmd_included
	#endinput
#endif
#define _izcmd_included

#define MAX_FUNC_NAME (32)

#define COMMAND:%1(%2) \
	forward cmd_%1(%2); \
	public cmd_%1(%2)

#define CMD:%1(%2) \
	COMMAND:%1(%2)

#define command(%1,%2,%3) \
	COMMAND:%1(%2, %3)

#define cmd(%1,%2,%3) \
	COMMAND:%1(%2, %3)

#if !defined isnull
	#define isnull(%1) ((!(%1[0])) || (((%1[0]) == '\1') && (!(%1[1]))))
#endif

forward OnPlayerCommandReceived(playerid, cmdtext[]);
forward OnPlayerCommandPerformed(playerid, cmdtext[], success);

public OnPlayerCommandText(playerid, cmdtext[])
{
	if (funcidx("OnPlayerCommandReceived") != -1 && !CallLocalFunction("OnPlayerCommandReceived", "is", playerid, cmdtext))
		return 1;

	new pos, funcname[MAX_FUNC_NAME] = "cmd_";
	while (cmdtext[++pos] > ' ' && pos < MAX_FUNC_NAME - 4)
		funcname[pos + 3] = tolower(cmdtext[pos]);
	while (cmdtext[pos] == ' ')
		pos++;

	new success;
	if (cmdtext[pos])
		success = CallLocalFunction(funcname, "is", playerid, cmdtext[pos]);
	else
		success = CallLocalFunction(funcname, "is", playerid, "\1");

	if (funcidx("OnPlayerCommandPerformed") != -1)
		return CallLocalFunction("OnPlayerCommandPerformed", "isi", playerid, cmdtext, success);
	return success;
}

#if defined _ALS_OnPlayerCommandText
	#undef OnPlayerCommandText
#else
	#define _ALS_OnPlayerCommandText
#endif
#define OnPlayerCommandText zcmd_OnPlayerCommandText
forward zcmd_OnPlayerCommandText(playerid, cmdtext[]);
