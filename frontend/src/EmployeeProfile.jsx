
import { useState } from 'react'

function EmployeeProfile({ employee, onBack, onSave }) {
    const [isEditing, setIsEditing] = useState(false)
    const [form, setForm] = useState({ ...employee })
    const [documentFile, setDocumentFile] = useState(null)
    const [error, setError] = useState('')

    const handleChange = (e) => {
        const { name, value } = e.target
        setForm((previous) => ({
            ...previous,
            [name]: value
        }))
    }

    const handleDocumentUpload = (e) => {
        const file = e.target.files[0]

        if (!file) return

        const allowedTypes = [
            'application/pdf',
            'image/jpeg',
            'image/png'
        ]

        if (!allowedTypes.includes(file.type)) {
            setError('Please upload only PDF, JPG or PNG files.')
            e.target.value = ''
            return
        }

        if (file.size > 5 * 1024 * 1024) {
            setError('File size must not exceed 5 MB.')
            e.target.value = ''
            return
        }

        setDocumentFile(file)
        setError('')
    }

    const handleSave = () => {
        if (
            form.joiningDate &&
            form.exitDate &&
            form.exitDate < form.joiningDate
        ) {
            setError('Exit date cannot be earlier than joining date.')
            return
        }

        const updatedEmployee = {
            ...form,
            basicSalary: Number(form.basicSalary),
            documentName: documentFile
                ? documentFile.name
                : form.documentName
        }

        onSave(updatedEmployee)
        setIsEditing(false)
        setDocumentFile(null)
        setError('')
        alert('Employee details updated successfully!')
    }

    const handleCancel = () => {
        setForm({ ...employee })
        setDocumentFile(null)
        setError('')
        setIsEditing(false)
    }

    return (
        <div className="add-employee-page">
            <div className="employee-heading">
                <div>
                    <h1>Employee Profile</h1>
                    <p>View and manage employee information.</p>
                </div>

                <button type="button" className="secondary-btn" onClick={onBack}>
                    Back to Employee Master
                </button>
            </div>

            <div className="form-panel">
                <div className="employee-heading">
                    <div>
                        <h2>{employee.fullName}</h2>
                        <p>Employee ID: {employee.employeeId}</p>
                    </div>

                    {!isEditing && (
                        <button type="button" onClick={() => setIsEditing(true)}>
                            Edit Profile
                        </button>
                    )}
                </div>

                <h3>Personal & Employment Details</h3>

                <div className="form-grid">
                    <div>
                        <label>Full Name</label>
                        <input
                            name="fullName"
                            value={form.fullName || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>Employee ID</label>
                        <input value={form.employeeId || ''} readOnly />
                    </div>

                    <div>
                        <label>Department</label>
                        <input
                            name="department"
                            value={form.department || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>Designation</label>
                        <input
                            name="designation"
                            value={form.designation || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>Joining Date</label>
                        <input
                            type="date"
                            name="joiningDate"
                            value={form.joiningDate || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>Exit Date</label>
                        <input
                            type="date"
                            name="exitDate"
                            value={form.exitDate || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>Basic Monthly Salary (₹)</label>
                        <input
                            type="number"
                            name="basicSalary"
                            value={form.basicSalary ?? ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>
                </div>

                <h3>Statutory Details</h3>

                <div className="form-grid">
                    <div>
                        <label>UAN</label>
                        <input
                            name="uan"
                            value={form.uan || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>ESIC / IP Number</label>
                        <input
                            name="esicNumber"
                            value={form.esicNumber || ''}
                            onChange={handleChange}
                            readOnly={!isEditing}
                        />
                    </div>

                    <div>
                        <label>EPF Eligibility</label>
                        <input
                            value={form.epfEligible ? 'Eligible' : 'Not Eligible'}
                            readOnly
                        />
                    </div>

                    <div>
                        <label>EPS Eligibility</label>
                        <input
                            value={form.epsEligible ? 'Eligible' : 'Not Eligible'}
                            readOnly
                        />
                    </div>
                </div>

                <h3>E-Pehchan Document</h3>

                <div className="form-grid">
                    <div>
                        <label>Current Document</label>
                        <input
                            value={documentFile?.name || form.documentName || 'No document uploaded'}
                            readOnly
                        />
                    </div>

                    {isEditing && (
                        <div>
                            <label>Upload New Document</label>
                            <input
                                type="file"
                                accept=".pdf,.jpg,.jpeg,.png"
                                onChange={handleDocumentUpload}
                            />
                            <small>PDF, JPG or PNG. Maximum size: 5 MB.</small>
                        </div>
                    )}
                </div>

                {error && (
                    <p style={{ color: 'red', marginTop: '12px' }}>
                        {error}
                    </p>
                )}

                {isEditing && (
                    <div className="form-actions">
                        <button type="button" onClick={handleSave}>
                            Save Changes
                        </button>

                        <button
                            type="button"
                            className="secondary-btn"
                            onClick={handleCancel}
                        >
                            Cancel
                        </button>
                    </div>
                )}

                <p className="form-note">
                    Document name is currently stored in application memory.
                    Actual document storage requires backend integration.
                </p>
            </div>
        </div>
    )
}

export default EmployeeProfile
