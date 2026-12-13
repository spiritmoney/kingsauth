/** Roles of a project's team, and what each may do. Given to kingsAuth({ permissions }). */
export const teamRoles: Record<string, string[]> = {
  owner: ["*"],
  admin: [
    "project:read", "project:write", "project:billing",
    "org:read", "org:update", "member:read", "member:update", "member:remove",
    "invitation:create", "invitation:read", "invitation:revoke",
  ],
  developer: ["project:read", "project:write", "org:read", "member:read"],
  viewer: ["project:read", "org:read", "member:read"],
};
