import { useCallback, useEffect, useState } from "react";

import {
  Users,
  UserCheck,
  UserX,
  Search,
  RefreshCw,
  ShieldCheck,
  CheckCircle2,
  Ban,
} from "lucide-react";

import { useAuth } from "../auth/useAuth";

import {
  getUsers,
  updateUserStatus,
} from "../services/auth.api";

import "./UserManagement.css";

function formatDate(value) {
  if (!value) return "Never";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Unknown"
    : date.toLocaleString();
}

function UserManagement() {
  const { user } = useAuth();

  const [users, setUsers] = useState([]);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [updatingId, setUpdatingId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const result = await getUsers();

      setUsers(Array.isArray(result) ? result : []);
    } catch (err) {
      setError(
        err.message || "Unable to retrieve users"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.role !== "admin") return;

    const timer = setTimeout(() => {
      fetchUsers();
    }, 0);

    return () => clearTimeout(timer);
  }, [fetchUsers, user?.role]);

  async function handleStatusChange(account) {
    if (
      account.role === "admin" ||
      updatingId
    ) {
      return;
    }

    const nextStatus = !account.isActive;

    if (
      !nextStatus &&
      !window.confirm(
        `Disable the account for ${account.name}?`
      )
    ) {
      return;
    }

    setUpdatingId(account.id);
    setError("");
    setSuccess("");

    try {
      const updated = await updateUserStatus(
        account.id,
        nextStatus
      );

      setUsers((current) =>
        current.map((item) =>
          item.id === account.id ? updated : item
        )
      );

      setSuccess(
        nextStatus
          ? `${account.name}'s account is now active.`
          : `${account.name}'s account is now disabled.`
      );
    } catch (err) {
      setError(
        err.message || "Unable to update account"
      );
    } finally {
      setUpdatingId(null);
    }
  }

  if (user?.role !== "admin") {
    return (
      <div className="nf-users-error">
        Administrator access required.
      </div>
    );
  }

  const activeCount = users.filter(
    (account) => account.isActive
  ).length;

  const inactiveCount = users.length - activeCount;

  const query = search.trim().toLowerCase();

  const filteredUsers = users.filter((account) => {
    const matchesSearch =
      account.name?.toLowerCase().includes(query) ||
      account.email?.toLowerCase().includes(query);

    const matchesFilter =
      filter === "all" ||
      (filter === "active" && account.isActive) ||
      (filter === "inactive" && !account.isActive) ||
      (filter === "admin" && account.role === "admin");

    return matchesSearch && matchesFilter;
  });

  return (
    <section className="nf-users-page">
      <div className="nf-users-header">
        <p>
          Manage registered users and account access.
        </p>

        <button
          type="button"
          className="nf-users-refresh"
          onClick={fetchUsers}
          disabled={loading || Boolean(updatingId)}
        >
          <RefreshCw
            size={16}
            className={loading ? "nf-users-spin" : ""}
          />
          Refresh
        </button>
      </div>

      <div className="nf-users-stats">
        <div className="nf-users-stat">
          <Users size={23} color="#38bdf8" />

          <div>
            <span>Total users</span>
            <strong>{users.length}</strong>
          </div>
        </div>

        <div className="nf-users-stat">
          <UserCheck size={23} color="#4ade80" />

          <div>
            <span>Active users</span>
            <strong>{activeCount}</strong>
          </div>
        </div>

        <div className="nf-users-stat">
          <UserX size={23} color="#fbbf24" />

          <div>
            <span>Inactive / Pending</span>
            <strong>{inactiveCount}</strong>
          </div>
        </div>
      </div>

      <div className="nf-users-toolbar">
        <div className="nf-users-search">
          <Search size={18} />

          <input
            type="search"
            placeholder="Search by name or email..."
            value={search}
            onChange={(event) =>
              setSearch(event.target.value)
            }
          />
        </div>

        <select
          value={filter}
          aria-label="Filter users"
          onChange={(event) =>
            setFilter(event.target.value)
          }
        >
          <option value="all">All users</option>
          <option value="active">Active</option>
          <option value="inactive">
            Inactive / Pending
          </option>
          <option value="admin">
            Administrators
          </option>
        </select>
      </div>

      {error && (
        <div className="nf-users-error" role="alert">
          {error}
        </div>
      )}

      {success && (
        <div className="nf-users-success" role="status">
          {success}
        </div>
      )}

      <div className="nf-users-table-wrapper">
        <table className="nf-users-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
              <th>Registered</th>
              <th>Last login</th>
              <th>Action</th>
            </tr>
          </thead>

          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6}>
                  Loading users...
                </td>
              </tr>
            ) : filteredUsers.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  No matching users found.
                </td>
              </tr>
            ) : (
              filteredUsers.map((account) => (
                <tr key={account.id}>
                  <td>
                    <div className="nf-users-person">
                      <div className="nf-users-avatar">
                        {account.name
                          ?.charAt(0)
                          .toUpperCase() || "U"}
                      </div>

                      <div>
                        <strong>{account.name}</strong>
                        <span>{account.email}</span>
                      </div>
                    </div>
                  </td>

                  <td>
                    {account.role === "admin"
                      ? "Administrator"
                      : "User"}
                  </td>

                  <td>
                    <span
                      className={`nf-users-status ${
                        account.isActive
                          ? "active"
                          : "inactive"
                      }`}
                    >
                      {account.isActive
                        ? "Active"
                        : "Inactive / Pending"}
                    </span>
                  </td>

                  <td>
                    {formatDate(account.createdAt)}
                  </td>

                  <td>
                    {formatDate(account.lastLogin)}
                  </td>

                  <td>
                    {account.role === "admin" ? (
                      <span className="nf-users-protected">
                        <ShieldCheck size={16} />
                        Protected
                      </span>
                    ) : (
                      <button
                        type="button"
                        className={`nf-users-action ${
                          account.isActive
                            ? "disable"
                            : "approve"
                        }`}
                        disabled={Boolean(updatingId)}
                        onClick={() =>
                          handleStatusChange(account)
                        }
                      >
                        {account.isActive ? (
                          <Ban size={15} />
                        ) : (
                          <CheckCircle2 size={15} />
                        )}

                        {updatingId === account.id
                          ? "Updating..."
                          : account.isActive
                            ? "Disable"
                            : "Activate"}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="nf-users-footer">
        Showing {filteredUsers.length} of {users.length} users
      </p>
    </section>
  );
}

export default UserManagement;